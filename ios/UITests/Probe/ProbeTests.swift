import Foundation
import XCTest

/// Not a test of anything: `ios/scripts/probe` runs it to look at the app.
/// It is in the `Probe` plan alone.
final class ProbeTests: XCTestCase {
  @MainActor
  func testProbe() async throws {
    let environment = ProcessInfo.processInfo.environment
    let steps = try XCTUnwrap(environment["PROBE_STEPS"], "run ios/scripts/probe")
    let checks = try XCTUnwrap(environment["DIALED_CHECKS_DIR"])
    let driver = ProbeDriver(app: XCUIApplication(), output: URL(filePath: checks))
    try await driver.run(ProbeStep.read(from: steps))
  }
}
