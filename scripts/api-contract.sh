#!/bin/sh
# `npm run api:contract` (design 374, B4): Schemathesis drives every
# operation in openapi/v1.json against the app at API_CONTRACT_ORIGIN
# (http://localhost:3000 when unset) and fails on any answer the document
# does not say. The app must already be up, its local D1 migrated, with
# CI's .dev.vars: .github/workflows/api-contract.yml starts it so.
#
# scripts/api-contract/seed.ts signs a runner up with one closet piece and
# makes both credentials, into a file outside the tree that is deleted on
# exit. Sign-out is left out: it would end the session the other rows
# read with (test/api/auth.test.ts and the account journey hold it).
#
# POSIX sh because a TypeScript file under this repo's eslint config may
# not spawn a command (as scripts/e2e-ci.sh).

set -eu

# The Schemathesis release this was written against; raised by hand.
SCHEMATHESIS=4.36.4

root=$(git rev-parse --show-toplevel)
cd "$root"
origin=${API_CONTRACT_ORIGIN:-http://localhost:3000}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

npx --no-install tsx scripts/api-contract/seed.ts "$origin" "$work/credentials"
. "$work/credentials"
export API_CONTRACT_SESSION API_CONTRACT_TOKEN API_CONTRACT_PIECE

uvx --from "schemathesis==$SCHEMATHESIS" st \
  --config-file scripts/api-contract/schemathesis.toml \
  run openapi/v1.json \
  --url "$origin" \
  --exclude-operation-id sign-out \
  --report junit --report-dir "${API_CONTRACT_REPORTS:-$work/reports}"
