#!/bin/sh
# Whether a push to main changed anything the Worker ships since main last
# passed CI (design 375, REPO-08): ci.yml's `changes` job runs it on a push
# and `bundle`, and so the deploy, waits on its answer. Prints
# `deploy=true` or `deploy=false` for $GITHUB_OUTPUT, and why on stderr.
#
# The base is the newest successful main CI run's commit, not HEAD^: a
# newer push replaces a pending main run, and the run that replaced it
# carries that merge too. Only ios/ and docs/ios/ are not shipped. Every
# doubt deploys: no run found, gh failing, a base not in this history, a
# diff git cannot give, or nothing changed at all (a re-run). A wrongly
# skipped deploy is silent; a needless one costs a minute.
# Needs: GITHUB_REPOSITORY, GH_TOKEN, a full-depth checkout.
set -u

deploy() {
  echo "$1" >&2
  echo "deploy=true"
  exit 0
}

passed=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=1" \
  --jq '.workflow_runs[0].head_sha // empty' 2>/dev/null) || passed=""
[ -n "$passed" ] || deploy "No successful main run found: deploying."
git merge-base --is-ancestor "$passed" HEAD 2>/dev/null ||
  deploy "$passed, main's last pass, is not in this history: deploying."
changed=$(git diff --name-only "$passed" HEAD) ||
  deploy "No diff from $passed: deploying."
[ -n "$changed" ] || deploy "Nothing changed since $passed (a re-run): deploying."
shipped=$(printf '%s\n' "$changed" | grep -vE '^(ios/|docs/ios/)')
[ -z "$shipped" ] || deploy "The Worker's files changed since $passed: deploying."

echo "Only iOS changed since $passed: the deploy skips." >&2
echo "deploy=false"
