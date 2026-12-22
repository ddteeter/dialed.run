import XCTest

/// Text on every ground passes Apple's contrast audit in both themes
/// (DES-07). The exact ratios are `GroundTests`, on macOS.
final class ColorSpecimenTests: XCTestCase {
  @MainActor
  func testTextIsReadableOnEveryGround() throws {
    for theme in [XCUIDevice.Appearance.light, .dark] {
      let app = launchSpecimen("color", theme).app
      try auditContrast(of: app)
      app.swipeUp()
      keepScreenshot(of: app, "color end")
      try auditContrast(of: app)
      app.terminate()
    }
  }

  @MainActor
  private func auditContrast(of app: XCUIApplication) throws {
    var found: [String] = []
    try app.performAccessibilityAudit(for: .contrast) { issue in
      found.append("\(issue.element?.label ?? "no element"): \(issue.compactDescription)")
      return true
    }
    XCTAssertEqual(found, [])
  }
}
