# shellcheck shell=sh source-path=SCRIPTDIR
# Runs one test plan on the lane's simulator: what test-hosted, test-screens
# and journeys share (design 392). Sourced after lib/toolchain.sh.
#   run_plan <command> <test plan> <test target> <options>...
#   --only <Suite>[/<test>]   just that; repeat for more
#   --screen <Feature>        <Feature>ScreenTests, the screen tests of one
#   --changed                 the screen tests of the FeatureUI packages
#                             changed since main; all of them when the design
#                             system or the harness changed
#   --size ax5  --appearance dark  --reduce-motion  --record
#                             reach the tests as environment variables
#   --fresh                   erases the simulator first
# shellcheck source=run.sh
. "$IOS_DIR/scripts/lib/run.sh"
# shellcheck source=slots.sh
. "$IOS_DIR/scripts/lib/slots.sh"

PLAN_OPTIONS="[--only <Suite>[/<test>]] [--screen <Feature>] [--changed] [--size ax5] [--appearance dark] [--reduce-motion] [--record] [--fresh]"

# Whether the last build is older than anything it was built from. A folder
# counts, because deleting a file changes only its folder.
build_is_stale() {
  [ -f "$IOS_DIR/.derived/built" ] && [ -d "$DERIVED/Build/Products" ] || return 0
  [ -n "$(find "$IOS_DIR/App" "$IOS_DIR/AppTests" "$IOS_DIR/UITests" "$IOS_DIR/Config" \
    "$IOS_DIR/Packages" "$IOS_DIR/project.yml" "$IOS_DIR/toolchain.env" \
    \( -name .build -o -name .swiftpm \) -prune -o -newer "$IOS_DIR/.derived/built" -print 2>/dev/null |
    head -n 1)" ]
}

# changed_features <files>: the features whose screens changed, one per
# line, or "all".
changed_features() {
  if echo "$1" | grep -qE '^ios/(Packages/DialedDesign|UITests/Support/|App/|project\.yml)'; then
    echo all
    return
  fi
  echo "$1" | sed -nE \
    -e 's|^ios/Packages/FeatureUI/([^/]+)FeatureUI/.*|\1|p' \
    -e 's|^ios/UITests/Screens/([^/]+)ScreenTests\.swift$|\1|p' | sort -u
}

run_plan() {
  command=$1
  plan=$2
  target=$3
  shift 3
  only=""
  fresh=""
  changed=""
  while [ "$#" -gt 0 ]; do
    # Each of these four needs a value.
    case "$1" in
    --only | --screen | --size | --appearance) [ -n "${2:-}" ] || usage "$command $PLAN_OPTIONS" ;;
    esac
    case "$1" in
    --only) only="$only $2" && shift ;;
    --screen) only="$only ${2}ScreenTests" && shift ;;
    --changed) changed=1 ;;
    --size)
      [ "$2" = ax5 ] || usage "$command $PLAN_OPTIONS"
      export TEST_RUNNER_DIALED_SIZE="$2" && shift
      ;;
    --appearance)
      case "$2" in light | dark) ;; *) usage "$command $PLAN_OPTIONS" ;; esac
      export TEST_RUNNER_DIALED_APPEARANCE="$2" && shift
      ;;
    --reduce-motion) export TEST_RUNNER_DIALED_REDUCE_MOTION=1 ;;
    --record) export TEST_RUNNER_A11Y_RECORD=1 ;;
    --fresh) fresh=1 ;;
    *) usage "$command $PLAN_OPTIONS" ;;
    esac
    shift
  done

  run_begin "$command"
  run_lane
  runtime=$(sim_runtime)
  [ -z "$runtime" ] || [ "$runtime" = "iOS-$(echo "$IOS_RUNTIME" | tr . -)" ] ||
    run_fail "simulator: $SIM_NAME runs $runtime, but toolchain.env pins iOS $IOS_RUNTIME; fix: run ios/scripts/lane-down, then lane-up"
  if [ -n "$changed" ]; then
    files=$(changed_files) || run_fail "git: no merge base with origin/main; fix: git fetch origin"
    features=$(changed_features "$files")
    [ -n "$features" ] || run_end 0 "tests=0 no screen changed"
    # A feature with no screen tests yet has nothing to run.
    if [ "$features" != all ]; then
      for feature in $features; do
        [ -f "$IOS_DIR/UITests/Screens/${feature}ScreenTests.swift" ] &&
          only="$only ${feature}ScreenTests"
      done
      [ -n "$only" ] || run_end 0 "tests=0 no screen tests for: $(echo "$features" | paste -s -d , -)"
    fi
  fi

  if build_is_stale; then
    "$IOS_DIR/scripts/build" >"$RUN_DIR/build.txt" || {
      code=$?
      # The errors, without the build's own RESULT line.
      sed '$d' "$RUN_DIR/build.txt"
      run_end "$code" "not built"
    }
  fi

  slot_acquire "$DIALED_LANE" || run_end 3
  # One that `sim boot` left booted stays so; one booted for this run does
  # not. simctl must not inherit the slot (descriptor 9).
  was=$(sim_state)
  if [ -n "$fresh" ]; then run_sim erase; else run_sim boot; fi

  set -- -testPlan "$plan"
  for name in $only; do
    set -- "$@" "-only-testing:$target/$name"
  done
  [ "$command" != journeys ] || set -- "$@" -parallel-testing-enabled NO
  mkdir -p "$RUN_DIR/checks"
  # Where checkScreen writes what it found, one JSON object per line.
  export TEST_RUNNER_DIALED_CHECKS_DIR="$RUN_DIR/checks"
  xcodebuild test-without-building -project "$PROJECT" -scheme Dialed \
    -destination "id=$SIM_UDID" -derivedDataPath "$DERIVED" \
    -disableAutomaticPackageResolution \
    -resultBundlePath "$RUN_DIR/$plan.xcresult" "$@" >"$RUN_DIR/xcodebuild.log" 2>&1
  code=$?
  [ "$was" = Booted ] || run_sim shutdown
  exec 9>&-

  if [ ! -d "$RUN_DIR/$plan.xcresult" ]; then
    grep 'error:' "$RUN_DIR/xcodebuild.log" | tail -n 3
    run_fail "xcodebuild: it left no result bundle; log: $RUN_DIR/xcodebuild.log"
  fi
  RUN_COMMAND="$command" RUN_SECONDS=$(run_seconds) \
    "$IOS_DIR/scripts/results" "$RUN_DIR/$plan.xcresult" >"$RUN_DIR/summary.txt"
  read_code=$?
  # xcodebuild failed, but every test it reports passed.
  if [ "$code" -ne 0 ] && [ "$read_code" -eq 0 ]; then
    grep 'error:' "$RUN_DIR/xcodebuild.log" | tail -n 3
    run_fail "xcodebuild: it exited $code with no failing test; log: $RUN_DIR/xcodebuild.log"
  fi
  cat "$RUN_DIR/summary.txt"
  exit "$read_code"
}
