# Reads what Xcode and Swift Testing record into one shape, and prints the
# lines and result.json of docs/ios/workplan/05-testing.md, section 6
# (design 392). `ios/scripts/results` and `test-logic` run it; its own tests
# are test/scripts/ios-results.node.test.ts, over recorded output.
#
# A case is {suite, test, result, attempts, failures: [{file, line, message}]}
# with result "passed", "failed", "skipped" or "expected".

def one_line: gsub("\\s+"; " ");
def short: if length > 300 then .[:299] + "…" else . end;

# xcresulttool puts the place at the front of the text: "File.swift:20: …".
# A crash or a time-out has none.
def failure:
  one_line
  | (capture("^(?<file>[^:]+\\.swift):(?<line>[0-9]+): (?<message>.*)$")
      | .line |= tonumber)
    // {file: null, line: null, message: .};

def failures_under: [.. | objects | select(.nodeType == "Failure Message") | .name | failure] | unique;

# `xcresulttool get test-results tests`. A case retried has a Repetition per
# attempt, and its own result is the last one's.
def xcresult_cases:
  def walk($suites):
    if .nodeType == "Test Case" then
      {
        suite: ($suites | join("/")),
        test: .name,
        result: ({"Passed": "passed", "Failed": "failed", "Skipped": "skipped", "Expected Failure": "expected"}[.result] // "failed"),
        attempts: ([.children[]? | select(.nodeType == "Repetition")] | [length, 1] | max),
        failures: failures_under
      }
    elif .nodeType == "Failure Message" then
      # Outside any case: the test runner itself failed.
      {suite: ($suites | join("/")), test: "(runner)", result: "failed", attempts: 1, failures: [.name | failure]}
    else
      (if .nodeType == "Test Suite" then $suites + [.name]
       elif (.nodeType | endswith("test bundle")) and ($suites | length) == 0 then []
       else $suites end) as $next
      | .children[]? | walk($next)
    end;
  [.testNodes[]? | walk([])];

# Swift Testing's event stream, as an array of its lines. A test that never
# ended (a crash) failed.
def event_cases:
  . as $lines
  | [$lines[] | select(.kind == "test" and .payload.kind == "function") | .payload]
  | map(
      .id as $id
      | [$lines[] | select(.kind == "event" and .payload.testID == $id) | .payload] as $events
      | [$events[] | select(.kind == "issueRecorded")] as $issues
      | [$issues[] | select(.issue.isKnown != true)
          | {
              file: ((.issue.sourceLocation._filePath // "") | split("/") | last // null),
              line: .issue.sourceLocation.line,
              message: ([.messages[]?.text] | join("; ") | one_line)
            }] as $failures
      | {
          suite: ($id | split("/") | .[:-2] | join("/") | if . == "" then ($id | split(".")[0]) else sub("^[^.]*\\."; "") end),
          test: .name,
          result: (
            if ($failures | length) > 0 then "failed"
            elif any($events[]; .kind == "testSkipped") then "skipped"
            elif any($events[]; .kind == "testEnded") | not then "failed"
            elif ($issues | length) > 0 then "expected"
            else "passed" end),
          attempts: 1,
          failures: (if ($failures | length) == 0 and (any($events[]; .kind == "testEnded" or .kind == "testSkipped") | not)
            then [{file: null, line: null, message: "it never finished: did the test process crash?"}]
            else $failures end)
        }
    );

# What checkScreen wrote, one JSON object per line with a `kind`.
def of_kind($checks; $kind): [$checks[] | select(.kind == $kind) | del(.kind)];

# The run's checks, as an array: a coverage finding for each of $screens that
# has no visit and is not $listed, and for each that has one and is.
def unvisited($screens; $listed):
  [.[] | select(.kind == "visit") | .screen] as $visited
  | $screens[]
  | . as $screen
  | (any($visited[]; . == $screen)) as $seen
  | select($seen == any($listed[]; . == $screen))
  | {kind: "coverage", screen: $screen, visited: $seen};

# report($cases; $checks; $run): result.json. $run holds command, durationS,
# device and artifacts. Only the last attempt of a retried case that passed
# counts, so it is flaky and not failed.
def report($cases; $checks; $run):
  ($cases | map(select(.result == "passed" and .attempts > 1))) as $flaky
  | {
      audit: of_kind($checks; "audit"),
      targets: of_kind($checks; "target"),
      transcripts: of_kind($checks; "transcript"),
      ax5: of_kind($checks; "ax5"),
      coverage: of_kind($checks; "coverage")
    } as $found
  | def count($result): $cases | map(select(.result == $result)) | length;
  {
    command: $run.command,
    status: (if count("failed") > 0 or ($found | any(.[]; length > 0)) then "failed" else "passed" end),
    durationS: $run.durationS,
    device: $run.device,
    counts: {
      tests: ($cases | length),
      passed: count("passed"),
      failed: count("failed"),
      skipped: count("skipped"),
      expected: count("expected"),
      flaky: ($flaky | length)
    },
    failures: [$cases[] | select(.result == "failed")
      | (if .failures == [] then [{file: null, line: null, message: "failed with no message"}] else .failures end)[] as $f
      | {suite, test} + $f],
    flaky: [$flaky[] | {suite, test, attempts}]
  } + $found + {artifacts: $run.artifacts};

def place: if .file == null then "-" else "\(.file):\(.line)" end;

# lines($dir): at most 20, the last the RESULT line.
def lines($dir):
  . as $r
  | [
      (.failures[] | "FAIL \(.suite)/\(.test) \(place) \(.message | short)"),
      (.audit[] | "AUDIT \(.screen)/\(.state) \(.type) \(.description | tojson) label=\(.label | tojson) id=\(.id) shot=\(.shot)"),
      (.targets[] | "TARGET \(.screen)/\(.state) \(.type) id=\(.id) label=\(.label | tojson) \(.width)x\(.height)"),
      (.transcripts[] | "TRANSCRIPT \(.screen)/\(.state) mismatch diff=\(.diff)"),
      (.ax5[] | "AX5 \(.screen)/\(.state) overflow id=\(.id) maxX=\(.maxX) width=\(.width)"),
      (.coverage[] | if .visited then "COVERAGE visited \(.screen) (remove its entry from a11y-coverage.json)"
        else "COVERAGE unvisited \(.screen) (no entry in a11y-coverage.json)" end),
      (.flaky[] | "FLAKY \(.suite)/\(.test) passed on retry \(.attempts)")
    ] as $all
  | (if ($all | length) > 19 then $all[:18] + ["… \(($all | length) - 18) more in \($dir)/result.json"] else $all end)[],
    ("RESULT \(.command) \(.status)"
      + " tests=\(.counts.tests) passed=\(.counts.passed) failed=\(.counts.failed) skipped=\(.counts.skipped)"
      + " expected=\(.counts.expected) flaky=\(.counts.flaky)"
      + " audit=\($r.audit | length) targets=\($r.targets | length) transcripts=\($r.transcripts | length)"
      + " coverage=\($r.coverage | length) \(.durationS)s dir=\($dir)");

# `xcresulttool get build-results`: the errors, the same one once, at most
# 15. $root is cut from each path. The place is in the URL's fragment,
# counted from 0.
def build_errors($root):
  def from_url:
    if . == null then ""
    else
      (capture("^file://(?<path>[^#]*)").path // "" | ltrimstr($root + "/")) as $path
      | (capture("StartingLineNumber=(?<n>[0-9]+)").n // null) as $line
      | (capture("StartingColumnNumber=(?<n>[0-9]+)").n // "0") as $column
      | if $line == null then "" else "\($path):\(($line | tonumber) + 1):\(($column | tonumber) + 1): " end
    end;
  reduce (.errors[]? | "[x] \(.sourceURL | from_url)\(.message | one_line | short)") as $e
    ([]; if index($e) then . else . + [$e] end)
  | if length > 15 then .[:14] + ["[x] … \(length - 14) more errors"] else . end
  | .[];
