import XCTest

/// The type specimen in both themes (DES-06): Apple's audit at the default
/// text size, where it finds the most, and nothing cut off at the largest.
final class TypeSpecimenTests: XCTestCase {
  /// Steps ruled to stop growing at AX2. The audit says so of each, and of
  /// nothing else.
  private let capped: Set = ["DISPLAY", "title", "mono-lg"]

  @MainActor
  func testTheAuditFindsOnlyTheRuledCaps() throws {
    for theme in [XCUIDevice.Appearance.light, .dark] {
      let app = launchSpecimen("type", theme).app
      var found: Set<String> = []
      try app.performAccessibilityAudit(for: [.dynamicType, .textClipped]) { issue in
        let step = issue.element?.label.split(separator: " ").first ?? "no element"
        found.insert("\(step): \(issue.compactDescription)")
        return true
      }
      XCTAssertEqual(found, Set(capped.map { "\($0): Dynamic Type font sizes are partially unsupported" }))
      app.terminate()
    }
  }

  @MainActor
  func testNothingIsCutOffAtTheLargestSize() {
    for theme in [XCUIDevice.Appearance.light, .dark] {
      let page = launchSpecimen("type", theme, size: "UICTContentSizeCategoryAccessibilityXXXL")
      let window = page.window.frame
      let texts = page.texts
      XCTAssertEqual(texts.count, 14)
      for text in texts {
        XCTAssertGreaterThanOrEqual(text.frame.minX, window.minX, text.label)
        XCTAssertLessThanOrEqual(text.frame.maxX, window.maxX, text.label)
      }
      for screenful in 2 ... 6 where texts.last?.isHittable == false {
        page.app.swipeUp(velocity: .slow)
        keepScreenshot(of: page.app, "\(theme == .dark ? "dark" : "light") largest \(screenful)")
      }
      XCTAssertEqual(texts.last?.isHittable, true)
      page.app.terminate()
    }
  }
}
