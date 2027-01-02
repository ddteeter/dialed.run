import XCTest

/// What VoiceOver finds in each content primitive (DES-11).
final class PrimitiveSpecimenTests: XCTestCase {
  @MainActor
  func testValuesAreSaidAsWordsAndWithoutTheirMarks() throws {
    let page = launchSpecimen("primitives", .light)
    for label in [
      "dialed.run", "8 minutes 20 seconds per mile", "@Runner", "38 to 46 degrees", "Indoor"
    ] {
      XCTAssertTrue(page.text(label).exists, label)
    }
    let spoken = try page.spoken()
    XCTAssertTrue(spoken.contains("2 hours ago"))
    let marked = spoken.filter {
      $0.contains("[") || $0.contains("·") || $0 == "INDOOR"
    }
    XCTAssertEqual(marked, [])
  }

  @MainActor
  func testAScreensOwnIdentifierOutranksTheSignature() {
    let page = launchSpecimen("primitives", .light)
    XCTAssertEqual(page.text("specimen.pace").label, "8 minutes 20 seconds per mile")
    XCTAssertEqual(page.text("38 to 46 degrees").identifier, "dr|mono-lg|ink")
  }

  @MainActor
  func testAnEmptySectionIsAbsentUnlessItSaysSo() {
    let page = launchSpecimen("primitives", .light)
    XCTAssertEqual(page.texts.count { $0.label == "Kit, 2" }, 3)
    XCTAssertFalse(page.text("Absent").exists)
    XCTAssertTrue(page.text("Empty").exists)
    XCTAssertTrue(page.text("Nobody. That's normal.").exists)
  }

  @MainActor
  func testAnIconButtonHasItsNameAndRoomForAThumb() {
    let page = launchSpecimen("primitives", .light)
    let button = page.button("dialed.run")
    // A frame is measured in fractions: 44 can read as 43.9999.
    XCTAssertGreaterThan(button.frame.width, 43.99)
    XCTAssertGreaterThan(button.frame.height, 43.99)
    XCTAssertTrue(page.text("9").exists)
    button.tapAtRest()
    XCTAssertTrue(page.text("10").waitForExistence(timeout: .change))
  }

  @MainActor
  func testASlowLabelHoldsItsPlaceAndItsName() {
    let page = launchSpecimen("primitives", .light)
    let label = page.button("2 hours ago")
    // Before it is measured, since a tap scrolls to what is off screen.
    page.app.move("a swipe up") { page.app.swipeUp() }
    XCTAssertTrue(label.isHittable)
    let resting = label.frameAtRest()
    label.tapAtRest()
    // Past the 300 ms after which it shows.
    expectToStay(label, "the label")
    // A frame is measured in fractions, and two looks can differ by a hair.
    let held = label.frame.insetBy(dx: -0.01, dy: -0.01)
    XCTAssertTrue(held.contains(resting), "\(label.frame), not \(resting)")
    XCTAssertEqual(label.frame.width, resting.width, accuracy: 0.01)
    XCTAssertEqual(label.frame.height, resting.height, accuracy: 0.01)
    keepScreenshot(of: page.app, "slow label")
  }

  /// The part after one that wraps starts a line of its own. It stood beside the
  /// first line of the one before: "NOT ENOUGH[2–8°]".
  @MainActor
  func testAKitLineNeverPutsAPartBesideOneThatWraps() throws {
    let app = launchSpecimen("primitives", .light, size: "UICTContentSizeCategoryAccessibilityXL").app
    let page = AppPage(app: app)
    let line = page.text(containing: "Not enough twice, 2 to 8 degrees")
    page.bringToTheMiddle(line)
    let frame = line.frameAtRest()
    keepScreenshot(of: app, "a kit line that wraps, large text")
    let lines = try XCTUnwrap(DrawnLines(app.screenshot().image, in: frame))
    XCTAssertEqual(lines.areCut.count, 4, "the name, two lines, then the temperatures")
  }

  @MainActor
  func testBothThemesAreDrawnUpToTheLargestText() {
    for theme in [XCUIDevice.Appearance.light, .dark] {
      _ = launchSpecimen("primitives", theme)
      _ = launchSpecimen("primitives", theme, size: "UICTContentSizeCategoryAccessibilityXXXL")
    }
  }
}
