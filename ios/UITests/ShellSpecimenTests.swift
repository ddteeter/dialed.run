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
    let button = page.button("Log a run")
    XCTAssertTrue(button.isHittable)
    XCTAssertGreaterThanOrEqual(button.frame.width, 44)
    XCTAssertGreaterThanOrEqual(button.frame.height, 44)
    for name in ["Feed", "Closet", "Call", "You"] {
      XCTAssertFalse(page.tab(name).frame.intersects(button.frame), name)
    }
  }

  @MainActor
  func testLoggingARunLeavesTheTabWhereItWas() {
    let page = launchShell()
    page.tab("Closet").tap()
    page.button("Log a run").tap()
    XCTAssertTrue(page.barButton("Cancel").waitForExistence(timeout: 5))
    page.barButton("Cancel").tap()
    XCTAssertTrue(page.tab("Closet").waitForExistence(timeout: 5))
    XCTAssertTrue(page.tab("Closet").isSelected)
  }

  @MainActor
  func testAPushedScreenHasTheSystemsTitleAndBack() {
    let page = launchShell()
    page.button("A pushed screen").tap()
    XCTAssertTrue(page.barTitle("Run").waitForExistence(timeout: 5))
    XCTAssertTrue(page.tab("Feed").exists)
  }

  @MainActor
  private func launchShell() -> SpecimenPage {
    let app = XCUIApplication()
    app.launchEnvironment["DIALED_SPECIMEN"] = "shell"
    app.launch()
    let page = SpecimenPage(app: app)
    XCTAssertTrue(page.tab("Feed").waitForExistence(timeout: 10))
    keepScreenshot(of: app, "shell")
    return page
  }
}
