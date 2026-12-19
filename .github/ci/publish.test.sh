#!/usr/bin/env bash
set -euo pipefail

temp="$(mktemp -d)"
trap 'rm -rf -- "$temp"' EXIT
export RUNNER_TEMP="$temp"
export GITHUB_EVENT_PATH="$temp/event.json"
export LOG="$temp/log"
export IMAGE=ghcr.io/checconio-projects/gladys-bitcoin-monitor
export GH_TOKEN=fixture GITHUB_ACTOR=fixture GITHUB_REPOSITORY=fixture/repo
printf -v REVISION '%040d' 1
printf -v AMD64 'sha256:%064d' 1
printf -v ARM64 'sha256:%064d' 2
printf -v INDEX 'sha256:%064d' 3
export REVISION AMD64 ARM64 INDEX
export TIP="$REVISION" LATEST=8 FAIL_LATEST=0
printf '%s\n' '{"action":"published","release":{"id":8,"draft":false,"prerelease":false}}' > "$GITHUB_EVENT_PATH"

git() { printf '%s\n' "$REVISION"; }
gh() {
  case "$2" in
    */git/ref/heads/main) printf '{"object":{"sha":"%s"}}\n' "$TIP" ;;
    */releases/8) printf '{"tag_name":"1.2.3","draft":false,"prerelease":false,"published_at":"today"}\n' ;;
    */releases/latest) printf '{"id":%s}\n' "$LATEST" ;;
    */commits/refs/tags/1.2.3) printf '{"sha":"%s"}\n' "$TIP" ;;
    *) return 2 ;;
  esac
}
index_json() {
  printf '{"manifests":[{"digest":"%s","platform":{"os":"linux","architecture":"amd64"}},{"digest":"%s","platform":{"os":"linux","architecture":"arm64"}}]}\n' "$AMD64" "$ARM64"
}
docker() {
  jq -e '.auths["ghcr.io"].auth == "Zml4dHVyZTpmaXh0dXJl"' "$DOCKER_CONFIG/config.json" >/dev/null || return 2
  case "$*" in
    "buildx imagetools create --dry-run "*) index_json ;;
    "buildx imagetools create --metadata-file "*)
      printf '%s\n' "$7" >> "$LOG"
      printf '{"containerimage.descriptor":{"digest":"%s"}}\n' "$INDEX" > "$5"
      ;;
    "buildx imagetools create --tag "*)
      printf '%s\n' "$5" >> "$LOG"
      [[ "$6" == "$IMAGE@$INDEX" && "$FAIL_LATEST" == 0 ]]
      ;;
    "buildx imagetools inspect --raw "*) index_json ;;
    "buildx imagetools inspect "*) printf '%s\n' "$INDEX" ;;
    *) return 2 ;;
  esac
}
export -f git gh docker index_json

run() {
  : > "$LOG"
  if bash .github/ci/publish.sh > "$temp/out" 2>&1; then
    result=0
  else
    result=$?
  fi
  if compgen -G "$temp/bitcoin-publish.*" >/dev/null; then
    echo "Temporary Docker credentials were not cleaned up" >&2
    exit 1
  fi
}

export GITHUB_EVENT_NAME=push VERSION=dev
run
test "$result" = 0
test "$(cat "$LOG")" = "$IMAGE:dev"
TIP=older run
test "$result" = 0
test ! -s "$LOG"

export GITHUB_EVENT_NAME=release VERSION=1.2.3
run
test "$result" = 0
test "$(tail -n1 "$LOG")" = "$IMAGE:latest"
test "$(wc -l < "$LOG")" -eq 2
LATEST=9 run
test "$result" = 0
test "$(wc -l < "$LOG")" -eq 1
TIP=moved run
test "$result" != 0
test ! -s "$LOG"
FAIL_LATEST=1 run
test "$result" != 0
grep -q '1.2.3 verified.*push of latest attempted' "$temp/out"
ARM64='' run
test "$result" != 0
test ! -s "$LOG"
echo "Publication and cleanup simulations passed"
