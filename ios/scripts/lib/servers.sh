# shellcheck shell=sh source-path=SCRIPTDIR
# Sourced after lib/toolchain.sh by the commands that test against the
# lane's real Worker, journeys and test-api (design 411).
# shellcheck source=lane.sh
. "$IOS_DIR/scripts/lib/lane.sh"

# servers_start <command>: the lane's Worker and seed server, up, with
# API_BASE_URL and SEED_URL set; or the end of the run, as an environment
# failure. They stay up after it, so the next run starts at once; lane-env
# stop or lane-down stops them.
servers_start() {
  if ! said=$(lane_load && "$IOS_DIR/scripts/lane-env" start); then
    echo "$said" | grep -v '^RESULT '
    echo "RESULT $1 failed at=lane-env"
    exit 3
  fi
  lane_load || exit 3
}
