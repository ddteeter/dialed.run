# shellcheck shell=sh
# Sourced by build (design 419). Sentry's package brings 3.4 GB of prebuilt
# frameworks nothing here uses, unpacked again for each build folder. So the
# first build keeps its package folder in one shared place, and a new
# worktree's build starts from a copy-on-write clone, which takes no room.
# Both are only a head start: a build without them still works.
PACKAGES="$DERIVED/SourcePackages"
SHARED_PACKAGES="${DIALED_SHARED_PACKAGES:-$HOME/.dialed-ios/packages}"

# The pin the shared folder was made from, as its name.
packages_shared() {
  pin="$IOS_DIR/Packages/DialedCrashReporting/Package.resolved"
  [ -f "$pin" ] || return 1
  echo "$SHARED_PACKAGES/$(shasum -a 256 "$pin" | cut -c1-16)"
}

# packages_sums <folder>: the checksum of each framework unpacked there.
packages_sums() {
  jq -r '.object.artifacts[]?.source.checksum // empty' "$1/workspace-state.json" 2>/dev/null | sort
}

# packages_clone <from> <to> <shared>: clones the folder, and points the
# paths in it, which are absolute, at the shared copy, which outlives any
# worktree. It leaves a <to> that is already there alone.
packages_clone() {
  part="$2.$$"
  mkdir -p "$(dirname "$2")" && cp -Rc "$1" "$part" &&
    sed "s|\"[^\"]*/artifacts/|\"$3/artifacts/|" "$1/workspace-state.json" >"$part/workspace-state.json" &&
    [ ! -e "$2" ] && mv "$part" "$2" && return 0
  rm -rf "$part"
  return 1
}

# Clones the shared folder unless this build folder already has everything
# in it. One from before Sentry was added has none of it, and is replaced.
packages_seed() {
  shared=$(packages_shared) && [ -d "$shared" ] || return 0
  had=$(packages_sums "$PACKAGES")
  # An empty pattern would match every line, so a folder with none has "none".
  packages_sums "$shared" | grep -qvxF "${had:-none}" || return 0
  # A build stopped half way leaves this behind, and it would stop every later one.
  rm -rf "$PACKAGES.seed"
  packages_clone "$shared" "$PACKAGES.seed" "$shared" &&
    rm -rf "$PACKAGES" && mv "$PACKAGES.seed" "$PACKAGES"
  return 0
}

packages_keep() {
  shared=$(packages_shared) && [ ! -e "$shared" ] || return 0
  [ -z "$(packages_sums "$PACKAGES")" ] || packages_clone "$PACKAGES" "$shared" "$shared"
  return 0
}
