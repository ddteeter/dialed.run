import XCTest

/// The screens tier's planted failure: `TEST_RUNNER_PLANT_FAIL=1` makes it
/// fail, to see that `test-screens` reports a failure with its file and line.
final class PlantedFailureScreenTests: XCTestCase {
  func testItFailsOnlyWhenAFailureIsPlanted() {
    XCTAssertNotEqual(ProcessInfo.processInfo.environment["PLANT_FAIL"], "1")
  }
}
