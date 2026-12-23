import XCTest

/// The type specimen in both themes (DES-06): Apple's audit at the default
/// text size, where it finds the most, and nothing cut off at the largest.
final class TypeSpecimenTests: XCTestCase {
  /// The steps that do not grow at every size, which the audit names: three are
  /// ruled to stop at AX2, and two follow caption2, which the system itself
  /// holds at one size up to Large.
  private let held = ["DISPLAY", "title", "mono-lg", "MONO-XS", "MONO-SM"]
  /// The steps whose ruled line is no taller than their font's own, which the
  /// audit takes for a cut. The screenshots show nothing cut.
  private let tight = ["DISPLAY", "mono-lg", "MONO-XS"]

  @MainActor
  func testTheAuditFindsOnlyWhatIsRuled() throws {
    for theme in [XCUIDevice.Appearance.light, .dark] {
      let app = launchSpecimen("type", theme).app
      var found: Set<String> = []
      try app.performAccessibilityAudit(for: [.dynamicType, .textClipped]) { issue in
        let step = issue.element?.label.split(separator: " ").first ?? "no element"
        found.insert("\(step): \(issue.compactDescription)")
        return true
      }
      let expected = held.map { "\($0): Dynamic Type font sizes are partially unsupported" }
        + tight.map { "\($0): Text clipped" }
      XCTAssertEqual(found.symmetricDifference(expected), [])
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
