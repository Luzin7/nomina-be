#!/usr/bin/env bash
set -euo pipefail

read_digest() {
  timeout 30s docker buildx imagetools inspect "$1" --format '{{json .Manifest}}' |
    jq -er '.digest | select(test("^sha256:[0-9a-f]{64}$"))'
}

source_digest=$(read_digest "$IMAGE_NAME:sha-$GITHUB_SHA")
version_digest=$(read_digest "$IMAGE_NAME:v$VERSION")
if [[ "$source_digest" != "$version_digest" ]]; then
  echo 'Release image tags do not match; recovery refused' >&2
  exit 1
fi
printf '%s\n' "$source_digest"
