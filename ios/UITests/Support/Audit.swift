import XCTest

@MainActor
extension XCUIApplication {
  /// Apple's audit, with contrast asked for first and on its own. Every test
  /// audits through here.
  ///
  /// Apple's contrast check cuts a picture of each text out of the screen, and
  /// loops forever over one under 5 pixels tall. The Dynamic Type check resizes
  /// the page and puts it back a few points off, which can leave such a sliver
  /// at the edge. Asked first, contrast sees the page where the test left it.
  func audit(
    for types: XCUIAccessibilityAuditType = .all,
    _ isHandled: @escaping (XCUIAccessibilityAuditIssue) -> Bool = { _ in false }
  ) throws {
    for part in [types.intersection(.contrast), types.subtracting(.contrast)] where !part.isEmpty {
      try performAccessibilityAudit(for: part, isHandled)
    }
  }
}
