import XCTest

/// A debug specimen on screen: the one place that says how its parts are
/// found.
@MainActor
struct SpecimenPage {
  let app: XCUIApplication

  var window: XCUIElement {
    app.windows.firstMatch
  }

  var texts: [XCUIElement] {
    app.staticTexts.allElementsBoundByIndex
  }

  func text(_ label: String) -> XCUIElement {
    app.staticTexts[label].firstMatch
  }

  func button(_ label: String) -> XCUIElement {
    app.buttons[label]
  }

  func tab(_ label: String) -> XCUIElement {
    app.tabBars.buttons[label]
  }

  func barButton(_ label: String) -> XCUIElement {
    app.navigationBars.buttons[label]
  }

  func content(_ identifier: String) -> XCUIElement {
    app.scrollViews[identifier]
  }
}
