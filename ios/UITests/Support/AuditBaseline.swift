import XCTest

/// An issue Apple's audit raised.
struct AuditIssue: Hashable {
  let type: String
  let description: String
  let detail: String
  let label: String?
  let id: String?

  @MainActor
  init(_ issue: XCUIAccessibilityAuditIssue) {
    // The element may be gone by now, or never have been one.
    let element = issue.element.flatMap { $0.exists ? $0 : nil }
    self.init(
      type: Self.name(of: issue.auditType),
      description: issue.compactDescription,
      detail: issue.detailedDescription,
      label: element?.label,
      id: element?.identifier
    )
  }

  /// The audit calls the wordmark's name unreadable, and it is the product's
  /// name, said the same on the web. The owner allows that one finding on that
  /// one label (2026-12-23); anything else about it still fails.
  var isTheWordmarksName: Bool {
    type == "sufficientElementDescription" && description == "Label not human-readable" && label == "dialed.run"
  }

  init(type: String, description: String, detail: String = "", label: String? = nil, id: String? = nil) {
    self.type = type
    self.description = description
    self.detail = detail
    self.label = label
    self.id = id
  }

  private static func name(of type: XCUIAccessibilityAuditType) -> String {
    let names: [(XCUIAccessibilityAuditType, String)] = [
      (.contrast, "contrast"), (.elementDetection, "elementDetection"), (.hitRegion, "hitRegion"),
      (.sufficientElementDescription, "sufficientElementDescription"), (.dynamicType, "dynamicType"),
      (.textClipped, "textClipped"), (.trait, "trait")
    ]
    return names.first { type.contains($0.0) }?.1 ?? "type \(type.rawValue)"
  }
}

/// `UITests/a11y-audit-baseline.json`: what a stock Apple control raises that
/// nothing here can fix. The owner adds entries; a lane may only lower or
/// delete one (`test/architecture/ios-baselines.node.test.ts` holds its shape).
struct AuditBaseline {
  struct Entry: Decodable {
    let screen: String
    let state: String
    let type: String
    let description: String
    let label: String?
    let count: Int
  }

  let entries: [Entry]

  static func read(_ file: URL) throws -> AuditBaseline {
    try AuditBaseline(entries: JSONDecoder().decode([Entry].self, from: Data(contentsOf: file)))
  }

  /// The issues no entry covers, and one for each entry whose count is not
  /// exactly what was found.
  func unmatched(_ issues: [AuditIssue], screen: String, state: String) -> [AuditIssue] {
    var left = issues
    var wrong: [AuditIssue] = []
    for entry in entries where entry.screen == screen && entry.state == state {
      let isThis = { (issue: AuditIssue) in
        issue.type == entry.type && issue.description == entry.description && issue.label == entry.label
      }
      let found = left.count(where: isThis)
      left.removeAll(where: isThis)
      if found != entry.count {
        wrong.append(AuditIssue(
          type: entry.type,
          description: "\(entry.description): the baseline says \(entry.count), found \(found)",
          label: entry.label
        ))
      }
    }
    return left + wrong
  }
}
