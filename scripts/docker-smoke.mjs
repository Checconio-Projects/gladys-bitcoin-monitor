import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout } from "node:timers/promises";

const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8", timeout: 180000 });
const [image, platform, id = `bitcoin-monitor-test-${randomUUID()}`] =
  process.argv.slice(2);
assert.ok(
  image && platform,
  "usage: docker-smoke.mjs IMAGE PLATFORM [RESOURCE]",
);
const label = `org.opencontainers.image.ci-run=${id}`;
const manifest = JSON.parse(readFileSync("gladys-assistant-integration.json"));
const fixture = resolve("scripts/docker-fixture.mjs");
const containers = [];
let volumeCreated = false;
const isolated = ["--network", "none", "--read-only", "--label", label];

try {
  const metadata = JSON.parse(docker("image", "inspect", image))[0];
  assert.equal(`${metadata.Os}/${metadata.Architecture}`, platform);
  const config = metadata.Config;
  assert.equal(config.User, "node");
  assert.deepEqual(config.Entrypoint, ["dumb-init", "--"]);
  assert.deepEqual(config.Cmd, ["node", "index.js"]);
  assert.deepEqual(
    JSON.parse(config.Labels["io.gladysassistant.manifest"]),
    manifest,
  );
  assert.throws(
    () =>
      docker(
        "run",
        "--rm",
        ...isolated,
        image,
        "node",
        "verify-docker-manifest.mjs",
        "{}",
      ),
    (error) => {
      assert.match(
        String(error.stderr),
        /embedded Gladys manifest does not match/,
      );
      return true;
    },
  );
  process.stdout.write(
    docker(
      "run",
      "--rm",
      ...isolated,
      "--tmpfs",
      "/tmp",
      "--mount",
      `type=bind,src=${resolve("test")},dst=/app/test,readonly`,
      image,
      "node",
      "--test",
    ),
  );
  docker("volume", "create", id);
  volumeCreated = true;
  const common = [
    ...isolated,
    "--mount",
    `type=volume,src=${id},dst=/data`,
    "--mount",
    `type=bind,src=${fixture},dst=/app/docker-fixture.mjs,readonly`,
  ];
  for (const signal of ["SIGTERM", "SIGINT"]) {
    const amount = signal === "SIGTERM" ? "0.123" : "0.456";
    const name = `${id}-${signal.toLowerCase()}`;
    docker(
      "run",
      "-d",
      "--name",
      name,
      ...common,
      image,
      "node",
      "docker-fixture.mjs",
      "write",
      amount,
    );
    containers.push(name);
    let ready = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      if (docker("logs", name).includes("FIXTURE_READY")) {
        ready = true;
        break;
      }
      await setTimeout(250);
    }
    assert.ok(ready, "fixture must start");
    docker("stop", "--signal", signal, "--timeout", "15", name);
    assert.equal(
      docker("inspect", "--format", "{{.State.ExitCode}}", name).trim(),
      "0",
    );
    docker(
      "run",
      "--rm",
      ...common,
      image,
      "node",
      "docker-fixture.mjs",
      "read",
      amount,
    );
  }
  process.stdout.write(
    "Docker runtime, signals, manifest and persistence checks passed.\n",
  );
} finally {
  for (const name of containers) docker("rm", "-fv", name);
  if (volumeCreated) docker("volume", "rm", id);
}
