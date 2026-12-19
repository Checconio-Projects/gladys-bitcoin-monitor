# Bitcoin Monitor for Gladys Assistant

Bitcoin Monitor is a production-oriented external device integration for [Gladys Assistant](https://gladysassistant.com). It discovers five virtual devices that expose Bitcoin fee estimates, projected blocks, mempool pressure, chain and mining data, fiat prices, and a local transaction-cost simulator.

It uses the official [`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js) and the public REST API of [mempool.space](https://mempool.space/docs/api/rest). No account, API key, MQTT setup, Node-RED flow, telemetry, or manually created device is required.

## Features

- Precise fee rates and the first three projected blocks.
- Mempool backlog and fee-rate pressure at 1, 2, 5, and 10 sat/vB.
- Tip height and new-block details fetched only when the height changes.
- Difficulty-adjustment progress and current network hashrate/difficulty.
- BTC price in EUR, USD, GBP, CHF, CAD, AUD, or JPY.
- Persistent transaction simulator using amount, vSize, priority, current fee rates, and public price.
- Conservative, non-overlapping polling with timeout, exponential backoff, jitter, and `Retry-After` support.
- Last-known-good data retention and an application connection status in Gladys.

## Dashboard example

The integration includes five native widget types with twelve views for fees, transaction simulation, mempool pressure, block activity, mining difficulty, and market price. Requires **Gladys 5.1.0 or newer** and SDK 0.14.0.

Add Bitcoin widgets from the dashboard editor. The SDK exposes widget content, not an API to create an entire dashboard or place its cards automatically. The [English setup guide](docs/en.md#integration-widgets) and [French setup guide](docs/fr.md#widgets-de-lintégration) describe the three-column layout matching the reference below.

![Bitcoin Monitor dashboard example in Gladys](docs/images/bitcoin-monitor-dashboard.png)

## Discovered devices

```text
Bitcoin Monitor
├── Bitcoin Fees
├── Bitcoin Mempool
├── Bitcoin Network
├── Bitcoin Market
└── Bitcoin Transaction Simulator
```

Discovery does not create devices behind the user's back. Open the integration's **Discovery** tab and create the devices you want. States are published only for devices and features that exist in Gladys.

## Installation from the decentralized store

After the first public release is indexed:

1. Open **Integrations** in Gladys.
2. Search for **Bitcoin Monitor**.
3. Review the manifest and install it.
4. Configure the currency, polling, and simulator defaults.
5. Open **Discovery** and create the five virtual devices (or only the ones you need).

## Configuration

| Key                       |   Default | Accepted values                   |
| ------------------------- | --------: | --------------------------------- |
| `currency`                |     `EUR` | EUR, USD, GBP, CHF, CAD, AUD, JPY |
| `fast_poll_seconds`       |        60 | 30–900 seconds                    |
| `difficulty_poll_seconds` |       600 | 300–3600 seconds                  |
| `hashrate_poll_seconds`   |      1800 | 600–21600 seconds                 |
| `default_tx_vsize`        |       250 | 50–10000 vB                       |
| `default_priority`        | `fastest` | fastest, half_hour, hour, economy |

The Configuration screen also exposes **Test connection**, **Refresh now**, and **Update transaction simulator** actions.

### Simulator input in Gladys

Gladys does not render a generic writable `sensor/decimal` feature as a numeric input. Bitcoin Monitor maps **Transfer amount (BTC)** to Gladys' supported numeric setpoint contract, with a `0.00000001 BTC` step, so it can be entered directly from a native device card. **Priority** is also directly editable. The integration's **Transaction simulator** widget offers amount, vSize and priority in its settings: press **Apply widget settings** to save them to the shared simulator. The existing **Update transaction simulator** configuration action remains available.

## Transport and freshness

The integration declares the `cloud` transport: public data and simulator estimates depend on mempool.space. Per-device badges show `cloud`, degraded `cloud` when only some sources work, or `unreachable` when none are healthy. Local simulator inputs remain editable during an outage. Badges are republished after reconnecting to Gladys and after device creation or updates.

Healthy unchanged values are republished on the first collection after five minutes to keep constant fees and simulator inputs visible in recent history. Failed or expired sources retain their cached values without publishing them as new measurements; widget values show **Unavailable** until recovery. Opening widgets reads the existing cache and never adds mempool.space requests.

## Simulator semantics

The transferred BTC amount does **not** determine the Bitcoin network fee. The estimate is:

```text
fee_sats = ceil(transaction_vsize × feerate_sat_per_vB)
fee_btc = fee_sats / 100,000,000
fee_fiat = fee_btc × public_BTC_price
```

The local BTC amount is used only to calculate the transfer's fiat value and the percentage represented by the fee. It is persisted in `/data/simulator-state.json` and is never sent to mempool.space.

Published numeric values are rounded before they are sent to Gladys, preventing JavaScript floating-point artifacts:

| Value                          | Precision  |
| ------------------------------ | ---------- |
| BTC price and transfer value   | 2 decimals |
| Fiat fees                      | 4 decimals |
| Feerates                       | 3 decimals |
| Percentages                    | 4 decimals |
| BTC values                     | 8 decimals |
| Satoshis and transaction vSize | Integer    |

Gladys stores these as numbers, so an insignificant trailing zero may be omitted (for example `0.034` instead of `0.0340`), but binary floating-point tails are never published.

## Data sources

- `/api/v1/fees/precise`
- `/api/v1/fees/mempool-blocks`
- `/api/mempool`
- `/api/v1/prices`
- `/api/blocks/tip/height`
- `/api/v1/blocks/:startHeight` only after a height change
- `/api/v1/difficulty-adjustment`
- `/api/v1/mining/hashrate/1m`

## Architecture

```text
index.js                         SDK bootstrap
src/api/mempoolClient.js         HTTP validation, timeout, retry and rate limiting
src/calculations/                Pure fee, mempool, advice and simulation calculations
src/devices/                     Five Gladys discovery/state definitions
src/services/collector.js        Last-known-good cache and batched publication
src/services/scheduler.js        Non-overlapping setTimeout scheduler
src/services/simulatorState.js   Atomic /data persistence
src/integration.js               SDK handlers and lifecycle orchestration
src/widgets.js                   Five native widget types and six history presets
src/services/sourceHealth.js     Per-source freshness and device dependencies
```

## Development

Validated runtime: Node.js **24.22.1 LTS** and npm 11.18.0. The package's
`engines.node >=20` remains a compatibility declaration for existing external
hosts, not a security certification of older runtimes. Use the corrected Node
24 LTS runtime for deployment.

```bash
npm ci
npm run format:check
npm run lint
npm test
```

GitHub Actions validates internal pull requests to `main` when opened, updated
or reopened. The PR must originate in this repository and neither its author
nor its triggering identities may be Dependabot. Checks include CI policy
tests, formatting, lint, npm tests and smoke tests on both native architectures.
The JUnit report is retained for one day, including on test failure. A new
event supersedes an obsolete run on the same PR.

To connect the integration directly to a development Gladys instance:

```bash
GLADYS_HOST_API_URL="http://localhost:1443" \
GLADYS_INTEGRATION_TOKEN="<token>" \
GLADYS_INTEGRATION_SELECTOR="bitcoin-monitor-dev" \
DATA_DIRECTORY="./data" \
LOG_LEVEL=debug \
npm start
```

The three `GLADYS_*` values are the current environment contract of the official SDK. Register all handlers before connection; the implementation already does this.

## Docker

```bash
BITCOIN_MANIFEST="$(jq -c . gladys-assistant-integration.json)"
docker buildx build --builder default --platform "$(docker version --format '{{.Server.Os}}/{{.Server.Arch}}')" --pull --no-cache --load --provenance=false --sbom=false \
  --build-arg "GLADYS_INTEGRATION_MANIFEST=${BITCOIN_MANIFEST}" \
  -t bitcoin-monitor:test .
docker run --rm --read-only --user 1000:1000 \
  --tmpfs /tmp:rw,noexec,nosuid,size=16m \
  -v bitcoin-monitor-data:/data \
  -e GLADYS_HOST_API_URL="http://<gladys-host>:<port>" \
  -e GLADYS_INTEGRATION_TOKEN="<token>" \
  -e GLADYS_INTEGRATION_SELECTOR="bitcoin-monitor-dev" \
  bitcoin-monitor:test
```

PowerShell equivalent for the build:

```powershell
$bitcoinManifest = Get-Content gladys-assistant-integration.json -Raw |
  ConvertFrom-Json |
  ConvertTo-Json -Compress -Depth 100
$platform = docker version --format '{{.Server.Os}}/{{.Server.Arch}}'
docker buildx build --builder default --platform $platform --pull --no-cache --load --provenance=false --sbom=false `
  --build-arg "GLADYS_INTEGRATION_MANIFEST=$bitcoinManifest" `
  -t bitcoin-monitor:test .
```

The build fails if the manifest label differs from the manifest copied into the image. Gladys uses the `io.gladysassistant.manifest` label for development installation by image name and for targeted image lifecycle management.

CI publishes `linux/amd64` and `linux/arm64` images to `ghcr.io/checconio-projects/gladys-bitcoin-monitor`.

### Node 24 security baseline and validation

Version 1.1.1 pins `node:24.22.1-alpine` to the multi-platform index digest
`sha256:06d7adf3e0ef61a13f1d28682726366f97a15aa1888c934d3ecec86c33918b53`.
The registry index was inspected on 2026-10-28 and includes amd64 and arm64.
Node 24.22.1 is the corrected LTS release listed in the official
[21 October security advisory](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases)
and [release notes](https://nodejs.org/en/blog/release/v24.22.1).
The same Dockerfile is used for CI and release builds. `npm ci --omit=dev`
requires the committed lockfile and its integrity hashes.

Local validation on 2026-10-28: `npm ci` succeeded and all 68 fixture/unit tests
passed on Windows with Node 24.22.1. These cover the real SDK's data mapping,
discovery, reconnect behavior, widgets, polling and atomic simulator persistence
using fictitious data. No production Gladys connection is used.
The pinned Alpine image was built locally on linux/amd64 and the isolated
Docker runtime checks passed. Docker Desktop initially returned HTTP 500 but
subsequently completed the checks without a service restart.

Build once on a native Docker host, then pass the local image and platform to
the smoke test. For example, on Linux AMD64:

```bash
image="bitcoin-monitor-ci:local-$"
trap 'docker image rm "$image"' EXIT
docker buildx build --builder default --platform linux/amd64 --pull --no-cache --load --provenance=false --sbom=false \
  --build-arg "GLADYS_INTEGRATION_MANIFEST=$(jq -c . gladys-assistant-integration.json)" \
  --tag "$image" .
node scripts/docker-smoke.mjs "$image" linux/amd64
```

The smoke test checks the image platform, user, embedded Gladys manifest and
startup configuration. It tests the Dockerfile manifest guard with a mismatched
manifest and runs the full npm suite within that image. Network-isolated,
read-only fixtures verify UID 1000, the actual dumb-init entrypoint, SIGTERM,
SIGINT, clean exit and state persistence on a disposable volume. They exercise
the real SDK shutdown hooks with stubbed connection and disconnection.

For each security update, verify the official Node 24 LTS advisory, inspect
`docker buildx imagetools inspect node:<patch>-alpine`, and update the Dockerfile
tag and index digest together, plus the CI/release Node version and fixture
version assertion. Run `npm ci`, formatting, lint, tests and the Docker smoke
check before release. Never substitute Node Current. The digest freezes the
base image, but `apk add dumb-init` still uses the Alpine package repository:
builds are not guaranteed byte-identical. Record the final image digest and
installed Alpine package versions for deployment and rollback; refresh the base
digest for Alpine security rebuilds even when the Node patch is unchanged.

### Hosting and operator rollback

This standalone Docker image runs `dumb-init -- node index.js` as `node`; it does
not install or use PM2. PM2 in a shared Web hosting image belongs to that host's
supervisor and runtime, which this Dockerfile neither updates nor validates.
For an existing external PM2 launch, keep the same environment contract and
entrypoint, select the corrected Node 24 interpreter explicitly, use a single
fork instance, and allow enough shutdown time for pending polling and state
writes. The SDK handles PM2's usual SIGINT as well as Docker's SIGTERM; PM2
itself and the shared Web image have not been executed in this audit. IPC
`shutdown` messages are not a supported substitute for these signals.

Operator recipe (not executed by this audit):

1. Validate the candidate image with the isolated checks above on the target
   architecture. Record its immutable image digest, Node version and package
   inventory, and retain the previous image digest and launch configuration.
2. Back up the existing `/data` volume privately with a consistent snapshot.
   Preserve UID/GID and permissions; bind mounts must be writable by UID 1000.
   Do not put the simulator state, tokens or host configuration in Git or CI
   artifacts.
3. During an approved maintenance window, stop the old integration gracefully
   with a sufficient timeout (for example 60 seconds), then start the candidate
   by digest with the same environment, selector and persistent `/data` mount.
   Do not run both instances against the same selector or volume concurrently.
4. Verify discovery, fresh measurements, simulator state and clean shutdown on
   the intended Gladys host. On failure, stop the candidate and restart the
   retained previous digest with the saved configuration and volume. Restore
   the private snapshot only if data recovery is necessary. This change does
   not migrate the state format.

The npm download cache `.npm-cache/` is excluded from Git, formatting, lint and
the Docker build context. It is local disposable data, not a release artifact.

## Publishing

- A push to `main` builds both architectures. CI reuses successful PR
  validations only when GitHub links the complete pushed range to a merged
  internal PR and the integrated tree matches the tested PR head. Missing,
  ambiguous or unsuccessful proof triggers validation. CI can skip a push
  already superseded when it checks `main`. Only the current tip can update
  the mutable `dev` tag.
- Prepare the next stable version manually. Use
  `npm version X.Y.Z --no-git-tag-version` to update the package and lockfile.
  Set the Gladys manifest `version` to the same number and `docker_image` to
  `ghcr.io/checconio-projects/gladys-bitcoin-monitor:X.Y.Z`. Review, validate
  and integrate these changes. Create the plain `X.Y.Z` tag on that exact
  commit and push it, then deliberately publish a stable GitHub Release for
  the tag. Successful publication also updates `latest` if this release is
  GitHub Latest. Verify the two platforms in the published index and matching
  tag digests when `latest` was updated.
- A Git tag alone leaves GHCR untouched. Stable releases and merges with
  proven PR validation rebuild without rerunning the suites. The fresh build
  can resolve different Alpine packages.

Each architecture builds once, natively, with a pulled base and an uncached
build. Publication jobs use Skopeo to stage the local images in GHCR by digest.
A GitHub Actions concurrency group shared by all publications serializes
public tag changes. The coordinator requires both digests, verifies the
two-platform index and checks the live `main` tip or release/tag under that
lock. Job-local Docker authentication uses `GITHUB_TOKEN`. The repository
needs write access to the existing public GHCR destination, including
permission to publish manifests by digest. CI checks anonymous read access
before staging so it cannot implicitly create a private package.

AMD64 stays on GitHub-hosted Ubuntu. A private Debian 13 runner may be enabled
only after approval and verification that its runner group restricts this
public repository to trusted workflows and excludes fork-controlled code.
A future private runner needs a preinstalled Docker daemon, the default
Buildx builder, Skopeo and jq with sufficient workspace/daemon capacity. CI
currently uses GitHub-hosted native `ubuntu-24.04-arm` for ARM64. For the first
internal PR after migration, check that the policy and JUnit steps and the
native smoke steps for **both** platforms actually ran and succeeded.

Migration verification covered the CI classifier, mocked registry publication
and cleanup, the npm suite, lint, formatting, and a native AMD64 build and
smoke test. The previous PR workflow took 75 seconds elapsed and 110 seconds
across its jobs in [run 47787807209](https://github.com/Checconio-Projects/gladys-bitcoin-monitor/actions/runs/47787807209).
The migrated workflow has no comparable run yet. Its first internal PR is
needed to verify the native ARM64 application build and GitHub step results.
A disposable TLS registry verified both Skopeo digest-only uploads and the
two-platform index assembled by the publication script with minimal fixtures
and with the published AMD64 and ARM64 images pulled from the old package.
The test version and `latest` returned identical index digests, and Skopeo
preserved that digest when copying the index to a separate bootstrap path.
This verification used no GHCR writes.

For Gladys catalog publication, rerun
`npx github:GladysAssistant/integration-store .` once the stable image is
available. Check the decentralized-store index and its `rejected.json` if
the integration is absent.

### Initialize the GHCR package

The release pipeline requires anonymous access to the destination before it
stages either architecture. A GHCR 403 can mean that the package is private
or that it has not been created. An organization package admin should first
check **Checconio-Projects → Packages** for `gladys-bitcoin-monitor`.

1. If the package exists, open **Package settings**, confirm the connected
   repository is `Checconio-Projects/gladys-bitcoin-monitor`, and grant that
   repository **Write** under **Manage Actions access** if it does not already
   have inherited write access. Repository linking and Actions access are
   separate settings.
2. If the package is absent, confirm the organization allows this repository
   to create container packages. A package admin can use the one-time workflow
   below to seed the new namespace with a reviewed image from the existing
   public package. GHCR creates the package as private. This provisioning
   workflow is separate from CI, uses only its own `GITHUB_TOKEN`, and writes
   only the `bootstrap` tag. Add it temporarily as
   `.github/workflows/initialize-ghcr.yml` to the default branch after review.
   Dispatch it on `main` with the verified index digest of an image already
   approved for public use. Resolve that digest with `docker buildx imagetools
inspect` on the chosen image tag. Return to step 1 once the package appears.
3. In the **new** package's **Package settings → Danger Zone**, select
   **Change visibility → Public** and confirm manually if the package is
   private and public visibility has been approved. Keep the existing
   `checconio` package and its settings intact.
4. Verify the destination from a clean environment without registry
   credentials. The command below must return successfully. Rerun CI for the
   current `main` commit if it stopped at the public-access check. After a
   successful `dev` publication, remove the temporary workflow and, if used,
   delete only the `bootstrap` package version from the new package after
   confirming it holds no `dev`, `latest`, or release tag.

```bash
skopeo list-tags docker://ghcr.io/checconio-projects/gladys-bitcoin-monitor
```

[GHCR first-publish behavior](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)
and [package visibility and Actions access](https://docs.github.com/en/packages/learn-github-packages/configuring-a-package-s-access-control-and-visibility).

<details>
<summary>One-time workflow for a package that does not exist</summary>

```yaml
name: Initialize GHCR package
"on":
  workflow_dispatch:
    inputs:
      seed_digest:
        description: Reviewed public AMD64/ARM64 index digest from the old package
        required: true
        type: string

permissions:
  packages: write

jobs:
  initialize:
    if: github.repository == 'Checconio-Projects/gladys-bitcoin-monitor' && github.ref == 'refs/heads/main'
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    concurrency:
      group: ghcr-gladys-bitcoin-monitor
      queue: max
    steps:
      - name: Create the bootstrap version
        env:
          GH_TOKEN: ${{ github.token }}
          SEED_DIGEST: ${{ inputs.seed_digest }}
        run: |
          set -euo pipefail
          [[ "$SEED_DIGEST" =~ ^sha256:[a-f0-9]{64}$ ]]
          if ! command -v skopeo >/dev/null; then
            sudo apt-get update
            sudo apt-get install -y --no-install-recommends skopeo
          fi
          source="docker://ghcr.io/checconio/gladys-bitcoin-monitor@$SEED_DIGEST"
          destination="docker://ghcr.io/checconio-projects/gladys-bitcoin-monitor:bootstrap"
          umask 077
          work="$(mktemp -d "$RUNNER_TEMP/bitcoin-bootstrap.XXXXXXXX")"
          trap 'rm -rf -- "$work"' EXIT
          trap 'exit 130' INT
          trap 'exit 143' TERM
          skopeo inspect --raw "$source" | jq -e '
            [.manifests[] | select(.platform.os == "linux") | .platform.architecture]
            | sort == ["amd64","arm64"]
          ' >/dev/null
          printf '%s' "$GH_TOKEN" | skopeo login --authfile "$work/auth.json" \
            --username "$GITHUB_ACTOR" --password-stdin ghcr.io
          skopeo copy --all --preserve-digests --dest-authfile "$work/auth.json" \
            "$source" "$destination"
```

</details>

## Privacy and security

Bitcoin Monitor sends only documented public-data requests to the fixed `https://mempool.space` endpoint. It has no telemetry, tracker, account, secret, inbound port, hardware access, sub-container, shell command, or Docker socket access. The API endpoint is not exposed in the Gladys configuration and legacy `api_base_url` values are ignored.

## License

Apache License 2.0. See [LICENSE](LICENSE).
