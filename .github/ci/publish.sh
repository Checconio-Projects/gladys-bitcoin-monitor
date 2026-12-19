#!/usr/bin/env bash
set -euo pipefail

work="$(mktemp -d "$RUNNER_TEMP/bitcoin-publish.XXXXXXXX")"
trap 'exit 130' INT
trap 'exit 143' TERM
export DOCKER_CONFIG="$work"
export BUILDX_CONFIG="$work/buildx"
state="No public tag mutation attempted"
cleanup() {
  local status=$?
  if (( status != 0 )); then
    echo "::error::Publication failed. $state. Check the registry before retrying." >&2
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT

[[ "$AMD64" =~ ^sha256:[a-f0-9]{64}$ ]]
[[ "$ARM64" =~ ^sha256:[a-f0-9]{64}$ ]]
test "$AMD64" != "$ARM64"
test "$(git rev-parse HEAD)" = "$REVISION"

umask 077
auth="$(printf '%s:%s' "$GITHUB_ACTOR" "$GH_TOKEN" | base64 -w0)"
jq -n --arg registry "${IMAGE%%/*}" --arg auth "$auth" '{auths: {($registry): {auth: $auth}}}' > "$DOCKER_CONFIG/config.json"
unset auth
sources=("$IMAGE@$AMD64" "$IMAGE@$ARM64")

assert_index() {
  jq -e --arg amd64 "$AMD64" --arg arm64 "$ARM64" '
    (.manifests | length) == 2 and
    ([.manifests[] | [.platform.os, .platform.architecture, .digest]] | sort) ==
      [["linux","amd64",$amd64],["linux","arm64",$arm64]]
  ' >/dev/null
}

docker buildx imagetools create --dry-run "${sources[@]}" | assert_index
api() {
  gh api "repos/$GITHUB_REPOSITORY/$1"
}
tag_digest() {
  docker buildx imagetools inspect "$IMAGE:$1" --format '{{.Manifest.Digest}}'
}

if [[ "$GITHUB_EVENT_NAME" == push && "$VERSION" == dev ]]; then
  tip="$(api git/ref/heads/main | jq -er .object.sha)"
  if [[ "$tip" != "$REVISION" ]]; then
    echo "::notice::main advanced; leaving dev unchanged"
    exit 0
  fi
elif [[ "$GITHUB_EVENT_NAME" == release && "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  release_id="$(jq -er '.release.id' "$GITHUB_EVENT_PATH")"
  jq -e '.action == "published" and .release.draft == false and .release.prerelease == false' "$GITHUB_EVENT_PATH" >/dev/null
  api "releases/$release_id" | jq -e --arg version "$VERSION" '
    .tag_name == $version and .draft == false and .prerelease == false and .published_at != null
  ' >/dev/null
  api "commits/refs/tags/$VERSION" | jq -e --arg sha "$REVISION" '.sha == $sha' >/dev/null
else
  echo "::error::Unexpected publication event or version"
  exit 1
fi

state="Push of $VERSION attempted"
docker buildx imagetools create --metadata-file "$work/index.json" \
  --tag "$IMAGE:$VERSION" "${sources[@]}"
index="$(jq -er '."containerimage.descriptor".digest' "$work/index.json")"
[[ "$index" =~ ^sha256:[a-f0-9]{64}$ ]]
test "$(tag_digest "$VERSION")" = "$index"
docker buildx imagetools inspect --raw "$IMAGE@$index" | assert_index
state="$VERSION verified at $index"

if [[ "$GITHUB_EVENT_NAME" == release ]]; then
  latest="$(api releases/latest | jq -er .id)"
  if [[ "$latest" != "$release_id" ]]; then
    echo "::notice::Release is not GitHub Latest; leaving latest unchanged"
    exit 0
  fi
  api "commits/refs/tags/$VERSION" | jq -e --arg sha "$REVISION" '.sha == $sha' >/dev/null
  state="$VERSION verified at $index; push of latest attempted"
  docker buildx imagetools create --tag "$IMAGE:latest" "$IMAGE@$index"
  test "$(tag_digest latest)" = "$index"
  echo "latest and $VERSION: $index"
else
  echo "$VERSION: $index"
fi
