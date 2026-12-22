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
      let app = launchSpecimen("type", theme, size: "UICTContentSizeCategoryL")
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
      let app = launchSpecimen("type", theme, size: "UICTContentSizeCategoryAccessibilityXXXL")
      let window = app.windows.firstMatch.frame
      let texts = app.staticTexts.allElementsBoundByIndex
      XCTAssertEqual(texts.count, 14)
      for text in texts {
        XCTAssertGreaterThanOrEqual(text.frame.minX, window.minX, text.label)
        XCTAssertLessThanOrEqual(text.frame.maxX, window.maxX, text.label)
      }
      for page in 2 ... 6 where texts.last?.isHittable == false {
        app.swipeUp(velocity: .slow)
        keepScreenshot(of: app, "\(theme == .dark ? "dark" : "light") largest \(page)")
      }
      XCTAssertEqual(texts.last?.isHittable, true)
      app.terminate()
    }
  }
}
