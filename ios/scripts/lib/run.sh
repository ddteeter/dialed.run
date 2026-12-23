# shellcheck shell=sh source-path=SCRIPTDIR
# Sourced after lib/toolchain.sh by the loop's commands (design 392): where a
# run's files go, how it ends, and the parts more than one command needs.
# Exit codes: 0 pass, 1 a test or check failed, 2 the build failed, 3 the
# environment did. The last line printed is the RESULT line.
# shellcheck source=lane.sh
. "$IOS_DIR/scripts/lib/lane.sh"

DERIVED="$IOS_DIR/.derived/dd"
PROJECT="$IOS_DIR/Dialed.xcodeproj"
export DERIVED PROJECT

# run_begin <command>: makes the run's folder, RUN_DIR, and points
# latest-<command> at it.
run_begin() {
  RUN_COMMAND=$1
  RUN_STARTED=$(date +%s)
  RUN_DIR="$IOS_DIR/.derived/results/$1-$(date +%Y%m%d-%H%M%S)-$$"
  mkdir -p "$RUN_DIR" || exit 3
  ln -sfn "$(basename "$RUN_DIR")" "$IOS_DIR/.derived/results/latest-$1"
}

run_seconds() { echo $(($(date +%s) - RUN_STARTED)); }

# run_end <exit code> [text]: the RESULT line of a run with no tests to count.
run_end() {
  case "$1" in 0) word=passed ;; *) word=failed ;; esac
  echo "RESULT $RUN_COMMAND $word${2:+ $2} $(run_seconds)s dir=$RUN_DIR"
  exit "$1"
}

run_fail() {
  echo "FAIL $1"
  run_end 3
}

usage() {
  echo "usage: $1"
  echo "RESULT $(basename -- "$0") failed usage"
  exit 3
}

# The lane, or the end of the run.
run_lane() {
  lane_load || run_end 3
}

# Runs sim, saying its last line only when it fails.
run_sim() {
  "$IOS_DIR/scripts/sim" "$@" >"$RUN_DIR/sim.log" 2>&1 9>&- && return 0
  tail -n 3 "$RUN_DIR/sim.log"
  run_end 3
}

sim_state() {
  xcrun simctl list devices -j |
    jq -r --arg udid "$SIM_UDID" '[.devices[][] | select(.udid == $udid) | .state][0] // "Missing"'
}

# The simulator's runtime as simctl names it, or nothing when it is gone.
sim_runtime() {
  xcrun simctl list devices -j |
    jq -r --arg udid "$SIM_UDID" '.devices | to_entries[]
      | select(any(.value[]; .udid == $udid)) | .key | sub("^.*\\."; "")'
}

# Files changed since the branch left main, uncommitted ones included, by
# their path in the repo.
changed_files() {
  repo=$(dirname "$IOS_DIR")
  base=$(git -C "$repo" merge-base HEAD origin/main) || return 3
  git -C "$repo" diff --name-only "$base"
  git -C "$repo" ls-files --others --exclude-standard
}
