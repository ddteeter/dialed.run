import XCTest

@MainActor
extension XCTestCase {
  /// Launches the app on a debug specimen, and waits for it to be drawn in the
  /// theme asked for: the first screens after a switch are still in the old one.
  func launchSpecimen(
    _ specimen: String,
    _ theme: XCUIDevice.Appearance,
    size: String = "UICTContentSizeCategoryL",
    arguments: [String] = []
  ) -> SpecimenPage {
    XCUIDevice.shared.appearance = theme
    let app = XCUIApplication()
    app.launchArguments += ["-UIPreferredContentSizeCategoryName", size] + arguments
    app.launchEnvironment["DIALED_SPECIMEN"] = specimen
    app.launch()
    let page = SpecimenPage(app: app)
    let name = "\(specimen).\(theme == .dark ? "dark" : "light")"
    XCTAssertTrue(page.content(name).waitForExistence(timeout: .change), name)
    keepScreenshot(of: app, "\(name) \(size)")
    return page
  }

  func keepScreenshot(of app: XCUIApplication, _ name: String) {
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }
}
