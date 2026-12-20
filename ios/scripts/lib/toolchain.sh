# shellcheck shell=sh source-path=SCRIPTDIR
# Sourced first by every script in ios/scripts/ (design 375, REPO-03):
#   . "$(dirname -- "$0")/lib/toolchain.sh"
# It reads the pins in ios/toolchain.env and selects Xcode through
# DEVELOPER_DIR alone. It never changes the machine's selected Xcode, and
# no script may: CI sets DEVELOPER_DIR to the runner's Xcode before calling.

IOS_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd) || exit 3
export IOS_DIR

set -a
# shellcheck source=../../toolchain.env
. "$IOS_DIR/toolchain.env"
set +a

DEVELOPER_DIR="${DEVELOPER_DIR:-$XCODE_APP/Contents/Developer}"
export DEVELOPER_DIR
