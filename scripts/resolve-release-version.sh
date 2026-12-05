#!/usr/bin/env bash
set -euo pipefail

version_pattern='^[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)?$'

if [[ -n "${RELEASE_VERSION:-}" ]]; then
  [[ "$RELEASE_VERSION" =~ $version_pattern ]] || { echo 'Invalid release version' >&2; exit 1; }
  printf '%s\n' "$RELEASE_VERSION"
  exit 0
fi

git cat-file -e "$GITHUB_SHA^{commit}"
tags=$(git tag --list 'v*' --contains "$GITHUB_SHA")
matches=()
while IFS= read -r tag; do
  version="${tag#v}"
  [[ "$version" =~ $version_pattern ]] || continue
  tagged_commit=$(git rev-list -n 1 "$tag")
  parent=$(git rev-parse "$tagged_commit^" 2>/dev/null || true)
  if [[ "$tagged_commit" == "$GITHUB_SHA" || "$parent" == "$GITHUB_SHA" ]]; then
    matches+=("$tag")
  fi
done <<< "$tags"

if (( ${#matches[@]} == 0 )); then
  exit 0
fi
if (( ${#matches[@]} != 1 )); then
  echo 'Ambiguous release tags; recovery refused' >&2
  exit 1
fi
if [[ ! "${GITHUB_RUN_ATTEMPT:-}" =~ ^[0-9]+$ ]] || (( GITHUB_RUN_ATTEMPT < 2 )); then
  echo 'Release already tagged; recovery requires an explicit rerun' >&2
  exit 1
fi

tag=${matches[0]}
tagged_commit=$(git rev-list -n 1 "$tag")
current_main=$(git rev-parse refs/remotes/origin/main)
if [[ "$current_main" != "$GITHUB_SHA" && "$current_main" != "$tagged_commit" ]]; then
  echo 'Main has advanced; recovery refused' >&2
  exit 1
fi
printf '%s\n' "${tag#v}"
