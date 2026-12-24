#!/bin/sh
# Seeds the local Stryker cache from CI (guardrails-core 0.14.0,
# `mutationCache.seedFrom`). The gate runs this with GUARDRAILS_SEED_DIR set
# to an empty directory and reads every report it leaves there.
#
# Mutation's run on `main` uploads one `stryker-incremental-<shard>` artifact
# per shard, red or green (.github/workflows/mutation.yml). Every artifact
# here comes from one run, so the shards agree on their sources.
#
# Not the run on the merge-base itself: `main` runs queue behind each other
# and a newer push replaces a pending one, so most merge commits never get a
# run. The newest measured `main` run whose commit this branch contains is
# the closest honest measurement. Guardrails checks each report's
# fingerprint (stryker version, config, lockfile) and drops any kill whose
# test file this branch changed, so an older run can't vouch for a newer
# test.
set -eu
: "${GUARDRAILS_SEED_DIR:?}"
looked=10
tried=0
if ! runs=$(sh "$(dirname "$0")/main-mutation-runs.sh" HEAD "$looked"); then
  echo "WARNING: Stryker will run COLD: main's mutation runs could not be listed. A cold push can take over an hour." >&2
  exit 1
fi
for run in $runs; do
  tried=$((tried + 1))
  # A run from before the upload step, or one whose every shard crashed,
  # has no artifact; try the next older one.
  if gh run download "$run" --pattern 'stryker-incremental-*' \
    --dir "$GUARDRAILS_SEED_DIR" 2>/dev/null; then
    exit 0
  fi
done
echo "WARNING: Stryker will run COLD: none of main's measured mutation runs ($tried in this branch's history, of the newest $looked) has a report to seed from. A cold push can take over an hour." >&2
exit 1
