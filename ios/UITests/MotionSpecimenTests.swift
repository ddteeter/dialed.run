import XCTest

/// What moves ends where it should (DES-09). The times and curves are
/// `MotionTests`, on macOS.
final class MotionSpecimenTests: XCTestCase {
  @MainActor
  func testAnElementArrivesAndLeavesAndAListFindsItsOrder() {
    let app = launchSpecimen("motion", .light)
    let arrival = app.staticTexts["arrival"]
    let base = app.staticTexts["base"], shell = app.staticTexts["shell"]
    XCTAssertFalse(arrival.exists)
    XCTAssertLessThan(base.frame.minY, shell.frame.minY)
    app.buttons["Play"].tap()
    XCTAssertTrue(arrival.waitForExistence(timeout: 2))
    XCTAssertGreaterThan(base.frame.minY, shell.frame.minY)
    app.buttons["Play"].tap()
    XCTAssertTrue(arrival.waitForNonExistence(timeout: 2))
    XCTAssertLessThan(base.frame.minY, shell.frame.minY)
  }
}
