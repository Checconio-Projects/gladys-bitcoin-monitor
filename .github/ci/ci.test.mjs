import assert from "node:assert/strict";
import test from "node:test";
import { assertReleaseFiles, classify, internalPull } from "./ci.mjs";

const repository = "Checconio-Projects/gladys-bitcoin-monitor";
const sha = "a".repeat(40);
const before = "b".repeat(40);
const head = "c".repeat(40);
const parent = "d".repeat(40);
const pr = {
  number: 8,
  user: { login: "contributor" },
  head: { sha: head, repo: { full_name: repository } },
  base: { ref: "main", repo: { full_name: repository } },
  merged: true,
  merge_commit_sha: sha,
  commits: 2,
};
const release = {
  id: 8,
  tag_name: "1.2.3",
  draft: false,
  prerelease: false,
  published_at: "2026-01-01T00:00:00Z",
};

function event(event, payload, api) {
  return classify({ repository, sha, event, payload, api });
}

const push = (api, extra) =>
  event("push", { ref: "refs/heads/main", after: sha, before, ...extra }, api);

function job(name, names) {
  return {
    name,
    conclusion: "success",
    steps: names.map((step) => ({ name: step, conclusion: "success" })),
  };
}

function evidence({
  parents = [before, head],
  jobs,
  tree = "same",
  owners = [pr],
} = {}) {
  const validations = [
    job("Validation plan and JUnit (PR 8)", [
      "Test CI policy",
      "Install, format and lint",
      "Run npm suite and write JUnit",
    ]),
    ...["amd64", "arm64"].map((arch) =>
      job(`PR validation / Native smoke (${arch})`, [
        "Build once on native Docker",
        "Run exact local image smoke",
      ]),
    ),
  ];
  const responses = {
    "git/ref/heads/main": { object: { sha } },
    [`commits/${sha}`]: {
      sha,
      parents: parents.map((ref) => ({ sha: ref })),
      commit: { tree: { sha: "same" } },
    },
    [`commits/${sha}/pulls`]: [pr],
    [`pulls/${pr.number}`]: pr,
    [`commits/${head}`]: { sha: head, commit: { tree: { sha: tree } } },
    [`commits/${parent}`]: { sha: parent, parents: [{ sha: before }] },
    [`commits/${parent}/pulls`]: owners,
    [`actions/workflows/ci.yml/runs?event=pull_request&status=success&head_sha=${head}&per_page=30`]:
      {
        workflow_runs: [
          {
            id: 77,
            run_attempt: 2,
            event: "pull_request",
            conclusion: "success",
            head_sha: head,
            head_repository: { full_name: repository },
            pull_requests: [],
          },
        ],
      },
    "actions/runs/77/attempts/2/jobs?per_page=100": {
      jobs: jobs ? jobs(validations) : validations,
    },
  };
  return async (path) => {
    assert.ok(Object.hasOwn(responses, path), path);
    return responses[path];
  };
}

test("internal contributor without optional association or repository IDs", async () => {
  assert.deepEqual(await event("pull_request", { pull_request: pr }), {
    sha: head,
    validate: true,
    version: "dev",
  });
});

test("forks and each Dependabot identity are rejected", async () => {
  const fork = {
    ...pr,
    head: { ...pr.head, repo: { full_name: "fork/repo" } },
  };
  assert.equal(internalPull(fork, repository), false);
  await assert.rejects(event("pull_request", { pull_request: fork }));
  await assert.rejects(
    event("pull_request", {
      pull_request: { ...pr, user: { login: "dependabot[bot]" } },
    }),
  );
  for (const role of ["actor", "triggeringActor"]) {
    await assert.rejects(
      classify({
        repository,
        event: "pull_request",
        payload: { pull_request: pr },
        [role]: "dependabot[bot]",
      }),
    );
  }
});

test("verified merge, squash and complete rebase reuse only the exact tested tree", async () => {
  for (const parents of [[before, head], [before], [parent]]) {
    assert.deepEqual(await push(evidence({ parents })), {
      sha,
      validate: false,
      version: "dev",
    });
  }
});

test("an obsolete main push stops before validation and staging", async () => {
  const api = async (path) => {
    assert.equal(path, "git/ref/heads/main");
    return { object: { sha: parent } };
  };
  assert.deepEqual(await push(api), {
    sha,
    validate: false,
    version: "dev",
    obsolete: true,
  });
});

test("direct, mixed or force-pushed commits and incomplete proof require tests", async () => {
  assert.equal(
    (
      await push(async (path) =>
        path.endsWith("/pulls")
          ? []
          : { sha, commit: { tree: { sha: "same" } } },
      )
    ).validate,
    true,
  );
  assert.equal(
    (await push(evidence({ parents: [parent], owners: [] }))).validate,
    true,
  );
  assert.equal(
    (
      await push(
        evidence({
          jobs(jobs) {
            jobs[0].name = "Validation plan and JUnit (PR 9)";
            return jobs;
          },
        }),
      )
    ).validate,
    true,
  );
  assert.equal((await push(evidence({ tree: "different" }))).validate, true);
  assert.equal((await push(evidence(), { forced: true })).validate, true);
  assert.equal(
    (
      await push(async () => {
        throw new Error("unavailable");
      })
    ).validate,
    true,
  );

  assert.equal(
    (await push(evidence({ jobs: (jobs) => jobs.slice(0, 2) }))).validate,
    true,
  );
  assert.equal(
    (
      await push(
        evidence({
          jobs(jobs) {
            jobs[2].steps[1].conclusion = "skipped";
            return jobs;
          },
        }),
      )
    ).validate,
    true,
  );
});

test("only a published stable release of the exact tag selects stable publication", async () => {
  const api = async (path) =>
    path.startsWith("releases/") ? release : { sha };
  const publish = (record, action = "published") =>
    event("release", { action, release: record }, api);
  assert.deepEqual(await publish(release), {
    sha,
    validate: false,
    version: "1.2.3",
  });
  await assert.rejects(publish(release, "created"));
  await assert.rejects(publish({ ...release, draft: true }));
  await assert.rejects(publish({ ...release, prerelease: true }));
  await assert.rejects(publish({ ...release, tag_name: "v1.2.3" }));
  await assert.rejects(publish({ ...release, tag_name: "1.2.3-beta" }));
  await assert.rejects(
    event("release", { action: "published", release }, async (path) =>
      path.startsWith("releases/") ? release : { sha: before },
    ),
  );
  await assert.rejects(push(api, { ref: "refs/tags/1.2.3" }));
  await assert.rejects(event("workflow_dispatch", {}));
});

test("all stable version fields, including lockfile root, must agree", () => {
  const version = release.tag_name;
  const image = "ghcr.io/checconio-projects/gladys-bitcoin-monitor";
  const manifest = { version, docker_image: `${image}:${version}` };
  const pkg = { version };
  const lock = { version, packages: { "": { version } } };
  assert.doesNotThrow(() =>
    assertReleaseFiles(version, image, pkg, lock, manifest),
  );
  assert.throws(() =>
    assertReleaseFiles(
      version,
      image,
      pkg,
      { ...lock, packages: {} },
      manifest,
    ),
  );
  assert.throws(() =>
    assertReleaseFiles(version, image, pkg, lock, {
      ...manifest,
      docker_image: `${image}:latest`,
    }),
  );
});
