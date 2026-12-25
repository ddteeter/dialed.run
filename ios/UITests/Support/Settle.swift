import XCTest

@MainActor
extension XCUIApplication {
  /// Waits until nothing on screen changes: no keyboard, no activity
  /// indicator, and two looks in a row the same. Checked in the middle of a
  /// transition, the audit answers differently on different devices.
  func settled(timeout: TimeInterval = 10) throws -> ScreenElement {
    let end = Date(timeIntervalSinceNow: timeout)
    var last = try ScreenElement(snapshot())
    repeat {
      RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.15))
      let now = try ScreenElement(snapshot())
      let isBusy = now.all.contains { $0.type == .keyboard || $0.type == .activityIndicator }
      if now == last, !isBusy {
        return now
      }
      last = now
    } while Date() < end
    throw ScreenCheckError.neverSettled
  }

  /// What a screen scrolls: the first list or scroll view under its root.
  func scroller(of screen: String) -> XCUIElement? {
    let root = descendants(matching: .any)["screen.\(screen)"].firstMatch
    let types: [XCUIElement.ElementType] = [.collectionView, .table, .scrollView]
    if types.contains(root.elementType) {
      return root
    }
    return types.map { root.descendants(matching: $0).firstMatch }.first { $0.exists }
  }

  /// Visits a settled screen one viewport at a time, from where it is to its
  /// end, and puts it back. Lazy rows exist only while they are on screen.
  func eachViewport(of screen: String, _ visit: (ScreenElement) throws -> Void) throws {
    var view = try settled()
    try visit(view)
    guard let scroller = scroller(of: screen) else { return }
    var drags = 0
    while drags < 40 {
      scroller.drag(from: 0.8, to: 0.2)
      let next = try settled()
      if next == view {
        break
      }
      drags += 1
      view = next
      try visit(view)
    }
    guard drags < 40 else { throw ScreenCheckError.endless(screen) }
    for _ in 0 ..< drags {
      scroller.drag(from: 0.2, to: 0.8)
    }
    _ = try settled()
  }
}

@MainActor
private extension XCUIElement {
  /// A slow drag that ends still, so nothing glides on after it.
  func drag(from start: Double, to end: Double) {
    // Near the edge, where a drag starts on no control.
    let point = { (height: Double) in self.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: height)) }
    point(start).press(forDuration: 0.05, thenDragTo: point(end), withVelocity: .default, thenHoldForDuration: 0.1)
  }
}

enum ScreenCheckError: Error, CustomStringConvertible {
  case neverSettled
  case endless(String)
  case wrongAppearance(String)

  var description: String {
    switch self {
    case .neverSettled: "the screen never settled: a keyboard, an activity indicator or something moving is still there"
    case let .wrongAppearance(asked): "the run asked for \(asked), and the screen was never drawn in it"
    case let .endless(screen): "\(screen) still scrolls after 40 viewports; check it with less data"
    }
  }
}
