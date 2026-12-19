#!/usr/bin/env bash
set -euo pipefail

work="$(mktemp -d "$RUNNER_TEMP/bitcoin-stage.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir "$work/image"

test "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$LOCAL_IMAGE")" = "$PLATFORM"
skopeo copy --format oci "docker-daemon:$LOCAL_IMAGE" "dir:$work/image"
digest="sha256:$(sha256sum "$work/image/manifest.json" | cut -d ' ' -f1)"

printf '%s' "$GH_TOKEN" | skopeo login --authfile "$work/auth.json" \
  --username "$GITHUB_ACTOR" --password-stdin "${IMAGE%%/*}"
skopeo copy --preserve-digests --dest-authfile "$work/auth.json" \
  "dir:$work/image" "docker://$IMAGE@$digest"
printf 'digest=%s\n' "$digest" >> "$GITHUB_OUTPUT"
