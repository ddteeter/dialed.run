import XCTest

/// What moves ends where it should (DES-09). The times and curves are
/// `MotionTests`, on macOS.
final class MotionSpecimenTests: XCTestCase {
  @MainActor
  func testAnElementArrivesAndLeavesAndAListFindsItsOrder() {
    let page = launchSpecimen("motion", .light)
    let arrival = page.text("arrival")
    let base = page.text("base"), shell = page.text("shell")
    XCTAssertFalse(arrival.exists)
    XCTAssertLessThan(base.frame.minY, shell.frame.minY)
    page.button("Play").tap()
    XCTAssertTrue(arrival.waitForExistence(timeout: 2))
    XCTAssertGreaterThan(base.frame.minY, shell.frame.minY)
    page.button("Play").tap()
    XCTAssertTrue(arrival.waitForNonExistence(timeout: 2))
    XCTAssertLessThan(base.frame.minY, shell.frame.minY)
  }
}
