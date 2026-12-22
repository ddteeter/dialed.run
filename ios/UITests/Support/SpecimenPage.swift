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

  func field(_ label: String) -> XCUIElement {
    app.textFields[label]
  }

  func secureField(_ label: String) -> XCUIElement {
    app.secureTextFields[label]
  }

  /// Whether typing goes to it, or does before long.
  func takesKeyboard(_ element: XCUIElement) -> Bool {
    let focused = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "hasKeyboardFocus == true"), object: element
    )
    return XCTWaiter().wait(for: [focused], timeout: 3) == .completed
  }

  func toggle(_ label: String) -> XCUIElement {
    app.switches[label]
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
