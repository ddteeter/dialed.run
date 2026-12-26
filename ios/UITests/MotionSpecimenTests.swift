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
    XCTAssertTrue(arrival.waitForExistence(timeout: .change))
    XCTAssertGreaterThan(base.frame.minY, shell.frame.minY)
    page.button("Play").tap()
    XCTAssertTrue(arrival.waitForNonExistence(timeout: .change))
    XCTAssertLessThan(base.frame.minY, shell.frame.minY)
  }

  /// The first half shows that the shots can tell a breath from stillness.
  @MainActor
  func testBracketsBreatheUnlessTheRunAsksForReduceMotion() {
    let moving = launchSpecimen("motion", .light)
    XCTAssertGreaterThan(looks(of: moving.text("[ ]")), 1)
    let still = launchSpecimen("motion", .light, arguments: ["-reduceMotion"])
    XCTAssertEqual(looks(of: still.text("[ ]")), 1)
  }

  /// How many ways an element is drawn over two of its breaths.
  @MainActor
  private func looks(of element: XCUIElement) -> Int {
    let end = Date(timeIntervalSinceNow: 1.8)
    var shots: Set<Data> = []
    while Date.now < end || shots.isEmpty {
      shots.insert(element.screenshot().pngRepresentation)
    }
    return shots.count
  }
}
