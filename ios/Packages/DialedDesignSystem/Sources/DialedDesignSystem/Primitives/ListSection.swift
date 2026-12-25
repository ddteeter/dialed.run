public import DialedDomain
public import SwiftUI
import DialedDesignCore

/// A titled list. With nothing in it the whole section is absent, heading and
/// all, unless its emptiness is worth saying (`whenEmpty`).
public struct ListSection<Item: Identifiable, Row: View, Empty: View>: View {
  private let title: Forms
  private let items: [Item]
  private let style: ListSectionStyle
  private let row: (Item) -> Row
  private let whenEmpty: Empty?

  public init(
    _ title: Forms,
    _ items: [Item],
    style: ListSectionStyle = .lines,
    @ViewBuilder row: @escaping (Item) -> Row,
    @ViewBuilder whenEmpty: () -> Empty
  ) {
    self.title = title
    self.items = items
    self.style = style
    self.row = row
    self.whenEmpty = whenEmpty()
  }

  public var body: some View {
    if !items.isEmpty || whenEmpty != nil {
      VStack(alignment: .leading, spacing: Space.step2) {
        Heading(title, .kicker)
        if items.isEmpty {
          whenEmpty
        } else {
          rows
        }
      }
    }
  }

  private var rows: some View {
    VStack(alignment: .leading, spacing: style.gap) {
      if style == .ruled {
        rule
      }
      ForEach(items) { item in
        row(item)
        if style == .ruled {
          rule
        }
      }
    }
  }

  private var rule: some View {
    Rectangle()
      .fill(.role(.hairline))
      .frame(height: 1)
      .accessibilityHidden(true)
  }
}

public extension ListSection where Empty == Never {
  init(
    _ title: Forms,
    _ items: [Item],
    style: ListSectionStyle = .lines,
    @ViewBuilder row: @escaping (Item) -> Row
  ) {
    self.title = title
    self.items = items
    self.style = style
    self.row = row
    whenEmpty = nil
  }
}

/// How a section's rows sit.
public enum ListSectionStyle: CaseIterable, Sendable {
  case lines
  /// Rows that stand alone.
  case cards
  /// Rows that touch, with a line over the first and under each.
  case ruled

  var gap: Double {
    switch self {
    case .lines: Space.step1
    case .cards: Space.step3
    case .ruled: 0
    }
  }
}
