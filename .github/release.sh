#!/usr/bin/env bash
# Creates the release on GitHub for a version tag: the section of CHANGELOG.md and the demo file that the READMEs link to.
#   bash .github/release.sh v1.2.3 demo.html    needs GH_TOKEN; can run again after a failure
#   bash .github/release.sh v1.2.3              only prints the text; fails when CHANGELOG.md says nothing about this version
set -euo pipefail
export TAG="$1" GH_REPO="${GITHUB_REPOSITORY:-}"
file="${2:-}" version="${TAG#v}"
stop() { echo "::error::$1" >&2; exit 1; }

changes="$(awk -v version="$version" '/^## / { found = ($2 == version); next } found && (NF || text) { text = 1; print }' CHANGELOG.md)"
if [ -z "$changes" ]; then stop "CHANGELOG.md has no section for $version"; fi
notes="$changes

**Look around without installing:** download the file \`nardane-demo.html\` below and open it in a browser on a computer. Password: \`pomegranate-demo\`. It shows an invented family, to look at only."
if [ -z "$file" ]; then echo "$notes"; exit; fi
if [ ! -s "$file" ]; then stop "$file is missing or empty"; fi

# It stays a draft, invisible to everybody, until the file is attached: the link in the READMEs always goes to the latest release.
# true: draft of a run that failed, continue with it; false: already published, leave it alone; empty: first run
draft="$(gh release list --limit 1000 --json tagName,isDraft --jq '.[] | select(.tagName == env.TAG) | .isDraft')"
if [[ $draft == *false* ]]; then echo "$version is already published"; exit; fi
if [ -z "$draft" ]; then
  gh release create "$TAG" "$file" --draft --verify-tag --title "$version" --notes "$notes"
else
  gh release upload "$TAG" "$file" --clobber
fi
gh release edit "$TAG" --draft=false --latest
