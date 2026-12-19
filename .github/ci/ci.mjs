import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const bot = "dependabot[bot]";
const shaPattern = /^[a-f0-9]{40}$/;
const versionPattern = /^[0-9]+\.[0-9]+\.[0-9]+$/;

export function internalPull(pr, repository, ...actors) {
  return (
    pr?.head?.repo?.full_name === repository &&
    ![pr.user?.login, ...actors].includes(bot)
  );
}

export function stableRelease(release) {
  return (
    release?.draft === false &&
    release.prerelease === false &&
    Boolean(release.published_at) &&
    versionPattern.test(release.tag_name)
  );
}

function commitPath(sha) {
  if (!shaPattern.test(sha)) throw new Error("Missing commit SHA");
  return `commits/${sha}`;
}

function passed(job, steps) {
  return (
    job?.conclusion === "success" &&
    steps.every((name) =>
      job.steps?.some(
        (step) => step.name === name && step.conclusion === "success",
      ),
    )
  );
}

export async function provedMerge({ before, sha, repository, api }) {
  try {
    const path = commitPath(sha);
    commitPath(before);
    const integrated = await api(path);
    if (integrated.sha !== sha || !integrated.commit?.tree?.sha) return false;

    const associated = await api(`${path}/pulls`);
    for (const candidate of associated) {
      if (candidate.merge_commit_sha !== sha) continue;
      const pr = await api(`pulls/${candidate.number}`);
      if (
        pr.merge_commit_sha !== sha ||
        pr.merged !== true ||
        pr.base?.ref !== "main" ||
        pr.base.repo?.full_name !== repository ||
        !internalPull(pr, repository)
      )
        continue;

      // A merge commit or squash must start at the previous main tip.
      // For a linear rebase, prove that the entire pushed range is one PR.
      let cursor = integrated;
      let count = 1;
      while (
        cursor.parents?.length === 1 &&
        cursor.parents[0].sha !== before &&
        count < Math.min(pr.commits, 25)
      ) {
        const parent = await api(commitPath(cursor.parents[0].sha));
        if (parent.sha !== cursor.parents[0].sha) break;
        const owners = await api(`${commitPath(parent.sha)}/pulls`);
        if (!owners.some((owner) => owner.number === pr.number)) break;
        cursor = parent;
        count += 1;
      }
      if (
        cursor.parents?.[0]?.sha !== before ||
        (count > 1 && (count !== pr.commits || cursor.parents.length !== 1))
      )
        continue;
      const head = await api(commitPath(pr.head.sha));
      if (
        head.sha !== pr.head.sha ||
        head.commit?.tree?.sha !== integrated.commit.tree.sha
      )
        continue;

      const runs = await api(
        `actions/workflows/ci.yml/runs?event=pull_request&status=success&head_sha=${head.sha}&per_page=30`,
      );
      for (const run of runs.workflow_runs) {
        if (
          run.event !== "pull_request" ||
          run.conclusion !== "success" ||
          run.head_sha !== head.sha ||
          run.head_repository?.full_name !== repository ||
          [run.actor?.login, run.triggering_actor?.login].includes(bot)
        )
          continue;
        const { jobs } = await api(
          `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`,
        );
        const quality = jobs.find(
          (job) => job.name === `Validation plan and JUnit (PR ${pr.number})`,
        );
        if (
          passed(quality, [
            "Test CI policy",
            "Install, format and lint",
            "Run npm suite and write JUnit",
          ]) &&
          ["amd64", "arm64"].every((arch) =>
            passed(
              jobs.find(
                (job) => job.name === `PR validation / Native smoke (${arch})`,
              ),
              ["Build once on native Docker", "Run exact local image smoke"],
            ),
          )
        )
          return true;
      }
    }
  } catch (error) {
    process.stderr.write(`Merge proof unavailable: ${error.message}\n`);
  }
  return false;
}

export async function classify({
  event,
  payload,
  repository,
  actor,
  triggeringActor,
  sha,
  api,
}) {
  if (
    event === "pull_request" &&
    internalPull(payload.pull_request, repository, actor, triggeringActor)
  )
    return {
      sha: payload.pull_request.head.sha,
      validate: true,
      version: "dev",
    };

  if (
    event === "push" &&
    payload.ref === "refs/heads/main" &&
    payload.after === sha
  ) {
    // Avoid expensive work on an obsolete push when the API confirms it.
    try {
      const current = await api("git/ref/heads/main");
      if (shaPattern.test(current.object?.sha) && current.object.sha !== sha) {
        return { sha, validate: false, version: "dev", obsolete: true };
      }
    } catch (error) {
      process.stderr.write(`Cannot check main freshness: ${error.message}\n`);
    }
    return {
      sha,
      validate:
        payload.forced ||
        !(await provedMerge({ before: payload.before, sha, repository, api })),
      version: "dev",
    };
  }

  if (
    event === "release" &&
    payload.action === "published" &&
    stableRelease(payload.release)
  ) {
    const version = payload.release.tag_name;
    const release = await api(`releases/${payload.release.id}`);
    const tag = await api(`commits/refs/tags/${version}`);
    if (
      !stableRelease(release) ||
      release.tag_name !== version ||
      tag.sha !== sha
    ) {
      throw new Error("Published release or tag has changed");
    }
    return { sha, validate: false, version };
  }
  throw new Error("Event is outside the CI policy");
}

export function assertReleaseFiles(version, image, pkg, lock, manifest) {
  if (
    [
      pkg.version,
      lock.version,
      lock.packages?.[""]?.version,
      manifest.version,
    ].some((value) => value !== version) ||
    manifest.docker_image !== `${image}:${version}`
  )
    throw new Error(
      "Tag, package, lockfile and Gladys manifest must describe the same release",
    );
}

const json = (file) => JSON.parse(readFileSync(file, "utf8"));

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const env = process.env;
  const api = async (path) => {
    const response = await fetch(
      `${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}/${path}`,
      {
        headers: {
          Authorization: `Bearer ${env.GH_TOKEN}`,
          Accept: "application/vnd.github+json",
        },
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!response.ok) throw new Error(`GitHub API ${path}: ${response.status}`);
    return response.json();
  };
  const result = await classify({
    event: env.GITHUB_EVENT_NAME,
    payload: json(env.GITHUB_EVENT_PATH),
    repository: env.GITHUB_REPOSITORY,
    actor: env.GITHUB_ACTOR,
    triggeringActor: env.TRIGGERING_ACTOR,
    sha: env.GITHUB_SHA,
    api,
  });
  const checkout = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  if (result.sha !== checkout || !shaPattern.test(result.sha)) {
    throw new Error("Checkout does not match the authorized revision");
  }
  if (result.version !== "dev") {
    assertReleaseFiles(
      result.version,
      env.IMAGE,
      json("package.json"),
      json("package-lock.json"),
      json("gladys-assistant-integration.json"),
    );
  }
  process.stdout.write(
    `Revision ${result.sha}: validation=${result.validate}, version=${result.version}\n`,
  );
  appendFileSync(
    env.GITHUB_OUTPUT,
    Object.entries(result)
      .map(([key, value]) => `${key}=${value}\n`)
      .join(""),
  );
}
