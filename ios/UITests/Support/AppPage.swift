import XCTest

/// The app on one of its screens: the one place that says how a screen's
/// parts are found.
@MainActor
struct AppPage {
  let app: XCUIApplication

  func screen(_ name: String) -> XCUIElement {
    app.descendants(matching: .any)["screen.\(name)"].firstMatch
  }

  func heading(_ label: String) -> XCUIElement {
    app.staticTexts[label].firstMatch
  }

  /// Text by what it says somewhere in it.
  func text(containing words: String) -> XCUIElement {
    app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
  }

  func button(_ label: String) -> XCUIElement {
    app.buttons[label].firstMatch
  }

  func field(_ label: String) -> XCUIElement {
    app.textFields[label].firstMatch
  }

  func secureField(_ label: String) -> XCUIElement {
    app.secureTextFields[label].firstMatch
  }

  /// A closet piece, by what is said first: its name.
  func piece(_ name: String) -> XCUIElement {
    app.descendants(matching: .any)
      .matching(NSPredicate(format: "label BEGINSWITH %@", "\(name), ")).firstMatch
  }
}

@MainActor
extension XCTestCase {
  /// Launches the app in a state its debug hooks play, with no server, and
  /// waits for `screen`.
  func launchStubbed(
    _ scenario: String, on screen: String, _ theme: XCUIDevice.Appearance = .light,
    size: String = "UICTContentSizeCategoryL"
  ) -> AppPage {
    XCUIDevice.shared.appearance = theme
    let app = XCUIApplication()
    app.launchArguments += ["-UIPreferredContentSizeCategoryName", size]
    app.launchEnvironment["DIALED_STUB_SCENARIO"] = scenario
    app.launch()
    let page = AppPage(app: app)
    XCTAssertTrue(page.screen(screen).waitForExistence(timeout: 10), screen)
    return page
  }

  func expect(_ element: XCUIElement, _ what: String) {
    XCTAssertTrue(element.waitForExistence(timeout: 5), what)
  }
}
