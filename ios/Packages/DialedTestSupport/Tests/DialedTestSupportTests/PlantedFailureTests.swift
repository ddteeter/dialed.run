import Foundation
import Testing

/// The logic tier's planted failure: `TEST_RUNNER_PLANT_FAIL=1` makes it
/// fail, to see that `test-logic` reports a failure with its file and line.
struct PlantedFailureTests {
  @Test func `it fails only when a failure is planted`() {
    #expect(ProcessInfo.processInfo.environment["PLANT_FAIL"] != "1")
  }
}
