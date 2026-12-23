import XCTest

/// The placeholder screen's page object. A test reaches the app only through
/// one of these, and making it waits for its screen.
@MainActor
struct PlaceholderScreen {
  let app: XCUIApplication

  init(_ app: XCUIApplication) {
    self.app = app
    app.waitForScreen("placeholder")
  }
}

@MainActor
extension XCUIApplication {
  func waitForScreen(_ id: String) {
    let root = descendants(matching: .any)["screen.\(id)"].firstMatch
    XCTAssertTrue(root.waitForExistence(timeout: 10), "screen.\(id) never appeared")
  }
}
