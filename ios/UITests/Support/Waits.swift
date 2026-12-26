import Foundation
import XCTest

/// How long a test waits. XCUITest looks about once a second, and a busy
/// machine can take several to draw: a wait of two seconds gets two looks.
extension TimeInterval {
  /// For what should come, or go. It ends as soon as that is so, and a pass
  /// takes no longer for it.
  static let change: TimeInterval = 15
  /// For what should stay. All of it is spent on a pass.
  static let hold: TimeInterval = 2
  /// For signing in and out. It is short on purpose: a longer one would hide a
  /// screen that is slow for a runner.
  static let session: TimeInterval = 5
  /// For the Home Screen to take over. That is up to iOS, not the app, and a
  /// busy machine has taken 16 seconds.
  static let homeScreen: TimeInterval = 60
  /// For the first screen after a launch, and nothing else: a new simulator has
  /// taken 27 seconds. `launch(_:until:_:)` logs how long each one took.
  static let launch: TimeInterval = 60
}

@MainActor
extension XCTestCase {
  /// Checks that something is there, and still is a moment later. `state` says
  /// what else to read when it is not.
  func expectToStay(
    _ element: XCUIElement, _ what: String, state: () -> String = { "" },
    file: StaticString = #filePath, line: UInt = #line
  ) {
    guard element.waitForExistence(timeout: .change) else {
      XCTFail("\(what) never came. \(state())", file: file, line: line)
      return
    }
    if element.waitForNonExistence(timeout: .hold) {
      let now = element.exists ? "and is back" : "and is gone"
      XCTFail("\(what) went, \(now). \(state())", file: file, line: line)
    }
  }

  /// Launches the app and waits for its first screen. How long that took goes to
  /// the test's log, as a warning if the screen was slower than `.change`: CI
  /// shows a warning on a pass too.
  func launch(_ app: XCUIApplication, until screen: XCUIElement, _ what: String) {
    let clock = ContinuousClock()
    let launch = clock.measure { app.launch() }
    var hasCome = false
    let wait = clock.measure { hasCome = screen.waitForExistence(timeout: .launch) }
    let isSlow = wait > .seconds(TimeInterval.change)
    let line = """
    \(isSlow ? "warning: " : "")the launch took \(launch.components.seconds) s, \
    then "\(what)" \(wait.components.seconds) s: \(name)

    """
    FileHandle.standardError.write(Data(line.utf8))
    XCTAssertTrue(hasCome, what)
  }
}
