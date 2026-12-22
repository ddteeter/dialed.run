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
      let app = launch(theme, size: "UICTContentSizeCategoryL")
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
      let app = launch(theme, size: "UICTContentSizeCategoryAccessibilityXXXL")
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

  @MainActor
  private func launch(_ theme: XCUIDevice.Appearance, size: String) -> XCUIApplication {
    XCUIDevice.shared.appearance = theme
    let app = XCUIApplication()
    app.launchArguments += ["-UIPreferredContentSizeCategoryName", size]
    app.launchEnvironment["DIALED_SPECIMEN"] = "type"
    app.launch()
    let name = theme == .dark ? "type.dark" : "type.light"
    XCTAssertTrue(app.scrollViews[name].waitForExistence(timeout: 10), name)
    keepScreenshot(of: app, "\(name) \(size)")
    return app
  }

  @MainActor
  private func keepScreenshot(of app: XCUIApplication, _ name: String) {
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }
}
