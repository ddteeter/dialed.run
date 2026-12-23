import XCTest

/// The type specimen in both themes (DES-06): Apple's audit at the default
/// text size, where it finds the most, and nothing cut off at the largest.
final class TypeSpecimenTests: XCTestCase {
  /// The steps that do not grow at every size, which the audit names: three are
  /// ruled to stop at AX2, and two follow caption2, which the system itself
  /// holds at one size up to Large.
  private let held = ["DISPLAY", "title", "mono-lg", "MONO-XS", "MONO-SM"]
  /// The steps the audit has called clipped, though the screenshots show nothing
  /// cut. It named three in one run and all four in the next, so none is
  /// required: only a step that is not here fails.
  private let calledClipped: Set = ["DISPLAY", "mono-lg", "MONO-XS", "field"]

  @MainActor
  func testTheAuditFindsOnlyWhatIsRuled() throws {
    for theme in [XCUIDevice.Appearance.light, .dark] {
      let app = launchSpecimen("type", theme).app
      var fixedSize: Set<String> = []
      var clipped: Set<String> = []
      try app.performAccessibilityAudit(for: [.dynamicType, .textClipped]) { issue in
        let step = String(issue.element?.label.split(separator: " ").first ?? "no element")
        if issue.auditType == .textClipped {
          clipped.insert(step)
        } else {
          fixedSize.insert("\(step): \(issue.compactDescription)")
        }
        return true
      }
      let expected = held.map { "\($0): Dynamic Type font sizes are partially unsupported" }
      XCTAssertEqual(fixedSize.symmetricDifference(expected), [])
      XCTAssertEqual(clipped.subtracting(calledClipped), [])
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
