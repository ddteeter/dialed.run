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

  /// The labels VoiceOver stops at. It says a button by its label alone, while
  /// XCUITest lists the texts drawn inside one, hidden or not.
  func spoken() throws -> [String] {
    var labels: [String] = []
    var waiting: [any XCUIElementSnapshot] = try [app.snapshot()]
    while let element = waiting.popLast() {
      if [.button, .staticText].contains(element.elementType) {
        labels.append(element.label)
      } else {
        waiting += element.children
      }
    }
    return labels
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
    return XCTWaiter().wait(for: [focused], timeout: .change) == .completed
  }

  func toggle(_ label: String) -> XCUIElement {
    app.switches[label]
  }

  /// A whole photo that has loaded. One still loading has the same label.
  func shownPhoto(_ label: String) -> XCUIElement {
    app.images.matching(identifier: "photo.shown")
      .matching(NSPredicate(format: "label == %@", label)).firstMatch
  }

  func tab(_ label: String) -> XCUIElement {
    app.tabBars.buttons[label]
  }

  func barButton(_ label: String) -> XCUIElement {
    app.navigationBars.buttons[label]
  }

  func barTitle(_ label: String) -> XCUIElement {
    app.navigationBars[label]
  }

  /// The title's words alone, without the bar round them.
  func barTitleText(_ label: String) -> XCUIElement {
    barTitle(label).staticTexts[label]
  }

  func content(_ identifier: String) -> XCUIElement {
    app.scrollViews[identifier]
  }

  /// Opens one of the sheet specimen's sheets, and waits for its content.
  func open(_ sheet: String) {
    button(sheet).tap()
    XCTAssertTrue(app.staticTexts[sheet].waitForExistence(timeout: .change), sheet)
  }

  /// Drags the page by an element on it, and stops there: no flick.
  func drag(_ element: XCUIElement, by height: CGFloat) {
    let start = element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    start.press(
      forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: height)),
      withVelocity: .slow, thenHoldForDuration: 0.3
    )
  }

  /// Drags a sheet down by its heading, as a hand would to close it: slowly,
  /// or with a flick.
  func swipeSheetAway(_ heading: String, _ speed: XCUIGestureVelocity = .default) {
    let top = app.staticTexts[heading].firstMatch.coordinate(
      withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)
    )
    top.press(
      forDuration: 0.05, thenDragTo: top.withOffset(CGVector(dx: 0, dy: 500)),
      withVelocity: speed, thenHoldForDuration: 0
    )
  }
}
