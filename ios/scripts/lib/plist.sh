# shellcheck shell=sh source-path=SCRIPTDIR
# Sourced after lib/toolchain.sh: the keys of Config/Debug-Info.plist, which a
# Debug app must have and a Release app must not (#2216).

DEBUG_PLIST="$IOS_DIR/Config/Debug-Info.plist"

# The keys at the top of a property list, one a line.
plist_keys() {
  plutil -convert json -o - -- "$1" 2>/dev/null | jq -r 'keys[]'
}

# debug_keys in|missing <App.app>: the Debug-only keys its Info.plist has, or
# lacks. Returns 3 when either file cannot be read, or there are no such keys.
debug_keys() {
  wanted=$(plist_keys "$DEBUG_PLIST")
  built=$(plist_keys "$2/Info.plist")
  [ -n "$wanted" ] && [ -n "$built" ] || return 3
  for key in $wanted; do
    if echo "$built" | grep -qxF "$key"; then found=in; else found=missing; fi
    [ "$found" != "$1" ] || echo "$key"
  done
}
