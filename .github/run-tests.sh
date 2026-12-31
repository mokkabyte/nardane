#!/usr/bin/env bash
# Runs all tests. Test files with a failure run once more, one after the other: the machines here are slow and shared, and a browser
# test then sometimes exceeds its time limit. A real mistake fails both times.
set -uo pipefail
log="$(mktemp)"

npm test 2>&1 | tee "$log" && exit 0

mapfile -t files < <(sed -nE 's/^test at (test\/[A-Za-z0-9._-]+\.test\.mjs):.*/\1/p' "$log" | sort -u)
if [ "${#files[@]}" -eq 0 ]; then exit 1; fi # did not even get as far as a result
echo "::warning::Second run for ${files[*]}"
node --disable-warning=ExperimentalWarning --test --test-concurrency=1 "${files[@]}"
