import XCTest

/// Everything one state of a screen showed, over all its viewports, and what
/// is wrong with it.
struct ScreenReading {
  private(set) var transcript = Transcript()
  private(set) var issues: [AuditIssue] = []
  private var targets: [String: ScreenElement] = [:]
  private var overflows: [String: (element: ScreenElement, window: CGRect)] = [:]
  /// Each control, and whether its middle was ever on screen.
  private var reached: [String: Bool] = [:]

  /// Reads the screen as it is now. At the largest text size Apple's audit
  /// finds less than at the default one, so it does not run there.
  @MainActor
  static func of(_ app: XCUIApplication, screen: String, isLargest: Bool) throws -> ScreenReading {
    var reading = ScreenReading()
    try app.eachViewport(of: screen) { view in
      try reading.add(view, issues: isLargest ? [] : audit(app))
    }
    return reading
  }

  @MainActor
  private static func audit(_ app: XCUIApplication) throws -> [AuditIssue] {
    var found: [AuditIssue] = []
    try app.audit { issue in
      found.append(AuditIssue(issue))
      // Handled here: the baseline decides, once the screen has been read.
      return true
    }
    return found
  }

  mutating func add(_ view: ScreenElement, issues now: [AuditIssue]) {
    transcript.add(view)
    // An element in two viewports is one issue; two alike in one are two.
    let known = Dictionary(grouping: issues, by: \.self).mapValues(\.count)
    for (issue, same) in Dictionary(grouping: now, by: \.self) {
      issues += Array(repeating: issue, count: max(0, same.count - (known[issue] ?? 0)))
    }
    for element in TargetWalk.tooSmall(in: view) {
      targets[element.line] = element
    }
    let window = view.frame
    for element in view.all.dropFirst() where !element.frame.isEmpty {
      let isControl = ScreenElement.interactive[element.type] != nil
      if isControl {
        let isSeen = window.contains(CGPoint(x: element.frame.midX, y: element.frame.midY))
        reached[element.line] = reached[element.line] == true || isSeen
      }
      let isPast = element.frame.maxX > window.maxX + 1 || element.frame.minX < window.minX - 1
      if isPast, isControl || !element.label.isEmpty {
        overflows[element.line] = (element, window)
      }
    }
  }

  var tooSmall: [ScreenElement] {
    targets.sorted { $0.key < $1.key }.map(\.value)
  }

  /// What crosses the window's side, with the window it crosses.
  var pastTheEdge: [(element: ScreenElement, window: CGRect)] {
    overflows.sorted { $0.key < $1.key }.map(\.value)
  }

  var neverReached: [String] {
    reached.filter { !$0.value }.keys.sorted()
  }
}
