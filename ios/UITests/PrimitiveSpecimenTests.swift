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
    button.tap()
    XCTAssertTrue(page.text("10").waitForExistence(timeout: 2))
  }

  @MainActor
  func testASlowLabelHoldsItsPlaceAndItsName() {
    let page = launchSpecimen("primitives", .light)
    let label = page.button("2 hours ago")
    // Before it is measured, since a tap scrolls to what is off screen.
    page.app.swipeUp()
    XCTAssertTrue(label.isHittable)
    let resting = label.frame
    label.tap()
    // Past the 300 ms after which it shows.
    XCTAssertFalse(label.waitForNonExistence(timeout: 1))
    XCTAssertEqual(label.frame, resting)
    keepScreenshot(of: page.app, "slow label")
  }

  @MainActor
  func testBothThemesAreDrawnUpToTheLargestText() {
    for theme in [XCUIDevice.Appearance.light, .dark] {
      _ = launchSpecimen("primitives", theme)
      _ = launchSpecimen("primitives", theme, size: "UICTContentSizeCategoryAccessibilityXXXL")
    }
  }
}
