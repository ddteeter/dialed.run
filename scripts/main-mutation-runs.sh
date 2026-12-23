#!/bin/sh
# Prints the ids of Mutation's completed push runs on `main`, newest first,
# keeping only a run whose commit is in the history of the ref given:
#
#   sh scripts/main-mutation-runs.sh <ref> <how many runs to look at> \
#     [<workflow file> [<status>]]
#
# Both seed readers take their runs from here: the local gate's
# (scripts/fetch-mutation-seed.sh, against HEAD) and a PR's shards in CI
# (.github/workflows/mutation.yml, against main as fetched there). The ref
# is passed in full where a tag could share its short name.
#
# The deploy decision (scripts/deploy-needed.sh) asks the same question of
# another workflow, so it names ci.yml and `success`; without them, it is
# Mutation's completed runs.
set -eu
ref=$1
limit=$2
workflow=${3:-mutation.yml}
status=${4:-completed}
runs=$(gh run list --workflow "$workflow" --branch main --event push \
  --status "$status" --limit "$limit" --json databaseId,headSha \
  --jq '.[] | "\(.databaseId):\(.headSha)"')
for run in $runs; do
  if git merge-base --is-ancestor "${run#*:}" "$ref" 2>/dev/null; then
    echo "${run%%:*}"
  fi
done
