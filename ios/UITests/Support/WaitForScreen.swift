import XCTest

@MainActor
extension XCUIApplication {
  func waitForScreen(_ id: String) {
    let root = descendants(matching: .any)["screen.\(id)"].firstMatch
    XCTAssertTrue(root.waitForExistence(timeout: 10), "screen.\(id) never appeared")
  }
}
