# shellcheck shell=sh
# Sourced after lib/toolchain.sh by the lane scripts (design 388): where a
# lane keeps its state, and what the machine's lanes share.

LANE_ENV="$IOS_DIR/.derived/lane.env"
WORKER_DIR="$IOS_DIR/.derived/worker"
export LANE_ENV WORKER_DIR

# Reads this worktree's lane.env, or says how to make one.
lane_load() {
  if [ ! -f "$LANE_ENV" ]; then
    echo "FAIL lane: no ios/.derived/lane.env; fix: run ios/scripts/lane-up <lane>"
    return 3
  fi
  set -a
  # shellcheck source=/dev/null
  . "$LANE_ENV"
  # The seed server's port follows the Worker's (e2e/support/seed-server.ts),
  # so it is worked out here and not kept in lane.env.
  SEED_PORT=$((DIALED_E2E_PORT + 100))
  SEED_URL="http://127.0.0.1:$SEED_PORT"
  export SEED_PORT SEED_URL
  set +a
}

# Every value of one key in the lane.env of any of the repo's worktrees,
# one per line: lane_values SIM_UDID
lane_values() {
  git -C "$IOS_DIR" worktree list --porcelain | sed -n 's/^worktree //p' |
    while IFS= read -r tree; do
      sed -n "s/^$1=//p" "$tree/ios/.derived/lane.env" 2>/dev/null
    done
}

# Holds the machine's lane list until the script exits, through file
# descriptor 8. lane-up and lane-prune take it, so two lanes never choose
# one number and a prune never sees a simulator whose lane.env is unwritten.
lanes_lock() {
  mkdir -p "$HOME/.dialed-ios" || return 3
  exec 8<>"$HOME/.dialed-ios/lanes.lock"
  if ! lockf -s -t 300 8; then
    echo "FAIL lane: another lane-up or lane-prune has held the lane list for 5 minutes"
    return 3
  fi
}

# Whether a simulator with this UDID exists.
lane_simulator_exists() {
  xcrun simctl list devices -j |
    jq -e --arg udid "$1" '[.devices[][] | select(.udid == $udid)] | length > 0' >/dev/null
}
