# shellcheck shell=sh
# Sourced after lib/toolchain.sh by a script that uses a simulator:
#   slot_acquire "$DIALED_LANE"
# At most SIM_SLOTS lanes run simulator tests at once on this machine
# (design 388). A slot is a kernel lock (`lockf`) on a file in
# ~/.dialed-ios/slots, held through file descriptor 9. It is freed when
# the script and every process it started have exited, however they died, so
# there is no stale slot to reclaim. The file's text names the holder, for
# the waiting line only; it is not the lock.

SLOTS_DIR="$HOME/.dialed-ios/slots"

# Each held slot's holder, as "32b (pid 123)", on one line.
slot_holders() {
  slot=1
  while [ "$slot" -le "$SIM_SLOTS" ]; do
    cat "$SLOTS_DIR/$slot" 2>/dev/null
    slot=$((slot + 1))
  done | paste -s -d , -
}

# slot_acquire <lane>: takes a free slot, waiting for one if none is. Gives
# up after SLOT_WAIT_S seconds (an hour when unset): returns 3, the
# environment-failure code, so a caller writes `slot_acquire "$lane" || exit 3`.
slot_acquire() {
  mkdir -p "$SLOTS_DIR" || return 3
  deadline=$(($(date +%s) + ${SLOT_WAIT_S:-3600}))
  waiting=""
  while :; do
    slot=1
    while [ "$slot" -le "$SIM_SLOTS" ]; do
      exec 9<>"$SLOTS_DIR/$slot"
      if lockf -s -t 0 9; then
        echo "$1 (pid $$)" >"$SLOTS_DIR/$slot"
        return 0
      fi
      exec 9>&-
      slot=$((slot + 1))
    done
    if [ "$(date +%s)" -ge "$deadline" ]; then
      echo "FAIL slot: none of the $SIM_SLOTS simulator slots came free; held by $(slot_holders)"
      return 3
    fi
    if [ -z "$waiting" ]; then
      echo "SLOT waiting for one of $SIM_SLOTS, held by $(slot_holders)"
      waiting=1
    fi
    sleep 1
  done
}
