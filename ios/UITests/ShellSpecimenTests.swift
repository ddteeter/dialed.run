import XCTest

/// The shell and its bars as VoiceOver finds them (DES-13).
final class ShellSpecimenTests: XCTestCase {
  @MainActor
  func testFourTabsAndTheButtonThatIsNotOne() {
    let page = launchShell()
    for name in ["Feed", "Closet", "Call", "You"] {
      XCTAssertTrue(page.tab(name).exists, name)
    }
    XCTAssertTrue(page.tab("Feed").isSelected)
    XCTAssertFalse(page.tab("Log a run").exists)
    checkLogARun(page)
  }

  @MainActor
  func testLogARunStandsAboveTheBarInTheDarkAndInTheLargestText() {
    let largest = "UICTContentSizeCategoryAccessibilityXXXL"
    checkLogARun(launchShell(.dark))
    checkLogARun(launchShell(.light, size: largest))
    checkLogARun(launchShell(.dark, size: largest))
  }

  /// The words are in the middle, so a tap at the end shows that the whole of
  /// it answers.
  @MainActor
  func testLogARunAnswersATapAtItsEnd() {
    let page = launchShell()
    page.button("Log a run").coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
    XCTAssertTrue(page.barButton("Cancel").waitForExistence(timeout: .change))
  }

  @MainActor
  func testLoggingARunLeavesTheTabWhereItWas() {
    let page = launchShell()
    page.tab("Closet").tap()
    page.button("Log a run").tap()
    XCTAssertTrue(page.barButton("Cancel").waitForExistence(timeout: .change))
    page.barButton("Cancel").tap()
    XCTAssertTrue(page.tab("Closet").waitForExistence(timeout: .change))
    XCTAssertTrue(page.tab("Closet").isSelected)
  }

  @MainActor
  func testAPushedScreenHasTheSystemsTitleAndBack() {
    let page = launchShell()
    page.button("A pushed screen").tap()
    XCTAssertTrue(page.barTitle("Run").waitForExistence(timeout: .change))
    XCTAssertTrue(page.tab("Feed").exists)
  }

  /// The title is drawn the same with the page at rest and with a block of the
  /// other theme's colour behind it.
  @MainActor
  func testNothingShowsBehindAPushedScreensTitle() {
    for theme in [XCUIDevice.Appearance.light, .dark] {
      let page = launchShell(theme)
      page.button("A pushed screen").tap()
      let block = page.text("Under the bar")
      XCTAssertTrue(block.waitForExistence(timeout: .change))
      let title = page.barTitleText("Run")
      let atRest = title.screenshot().pngRepresentation
      let start = block.frame.minY
      page.drag(block, by: -120)
      keepScreenshot(of: page.app, "pushed, scrolled \(theme == .dark ? "dark" : "light")")
      XCTAssertLessThan(block.frame.minY, start - 60)
      XCTAssertEqual(title.screenshot().pngRepresentation, atRest)
    }
  }

  @MainActor
  private func checkLogARun(_ page: SpecimenPage) {
    let button = page.button("Log a run")
    XCTAssertTrue(button.isHittable)
    XCTAssertGreaterThanOrEqual(button.frame.height, 44)
    // As wide as the bar, not only its words.
    XCTAssertGreaterThan(button.frame.width, page.app.frame.width / 2)
    for name in ["Feed", "Closet", "Call", "You"] {
      XCTAssertLessThanOrEqual(button.frame.maxY, page.tab(name).frame.minY, name)
    }
  }

  @MainActor
  private func launchShell(
    _ theme: XCUIDevice.Appearance = .light, size: String = "UICTContentSizeCategoryL"
  ) -> SpecimenPage {
    XCUIDevice.shared.appearance = theme
    let app = XCUIApplication()
    app.launchArguments += ["-UIPreferredContentSizeCategoryName", size]
    app.launchEnvironment["DIALED_SPECIMEN"] = "shell"
    app.launch()
    let page = SpecimenPage(app: app)
    XCTAssertTrue(page.tab("Feed").waitForExistence(timeout: .change))
    keepScreenshot(of: app, "shell \(theme == .dark ? "dark" : "light") \(size)")
    return page
  }
}
