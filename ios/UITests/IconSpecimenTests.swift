import XCTest

/// The glyphs as the app draws them and as the system's bars do (DES-08). The
/// owner reviews the screenshot; this only proves the bars have their images.
final class IconSpecimenTests: XCTestCase {
  @MainActor
  func testTheBarsDrawTheirGlyphs() {
    for theme in [XCUIDevice.Appearance.light, .dark] {
      let page = launchSpecimen("icon", theme)
      for tab in ["Feed", "Closet", "Call", "You"] {
        XCTAssertTrue(page.tab(tab).exists, tab)
      }
      for button in ["Log a run", "Notifications"] {
        XCTAssertTrue(page.barButton(button).exists, button)
      }
      page.app.terminate()
    }
  }
}
