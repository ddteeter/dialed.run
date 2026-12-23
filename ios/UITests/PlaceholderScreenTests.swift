import XCTest

/// The screens tier's first test: the app launches to the placeholder
/// screen, whose title is a header.
final class PlaceholderScreenTests: XCTestCase {
  @MainActor
  func testTheAppLaunchesToThePlaceholderTitle() {
    let app = XCUIApplication()
    app.launch()
    XCTAssertTrue(app.staticTexts["dialed.run"].waitForExistence(timeout: 10))
  }
}
