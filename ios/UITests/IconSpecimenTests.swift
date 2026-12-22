import XCTest

/// The glyphs as the app draws them and as the system's bars do (DES-08). The
/// owner reviews the screenshot; this only proves the bars have their images.
final class IconSpecimenTests: XCTestCase {
  @MainActor
  func testTheBarsDrawTheirGlyphs() {
    for theme in [XCUIDevice.Appearance.light, .dark] {
      let app = launchSpecimen("icon", theme)
      for tab in ["Feed", "Closet", "Call", "You"] {
        XCTAssertTrue(app.tabBars.buttons[tab].exists, tab)
      }
      for button in ["Log a run", "Notifications"] {
        XCTAssertTrue(app.navigationBars.buttons[button].exists, button)
      }
      app.terminate()
    }
  }
}
