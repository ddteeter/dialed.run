public import DialedDesignCore
public import DialedDomain
public import SwiftUI

/// One answer of a group, and how it is drawn and said.
public struct Choice<Value: Hashable>: Identifiable {
  public let id: Value
  let words: Forms
  let count: Int?

  /// `count` is how many there are of it, for a filter.
  public init(_ value: Value, _ words: Forms, count: Int? = nil) {
    id = value
    self.words = words
    self.count = count
  }

  var said: String {
    Forms(joining: [words, count.map { Forms("\($0)") }].compactMap(\.self)).said
  }
}

/// A few answers, all in view, as chips that wrap. A chip is words, never a
/// swatch, and the picked one is ink: a hue means a verdict.
public struct ChoiceChips<Field: FormFieldName, Value: Hashable>: View {
  private let field: Field
  private let scope: FormScope<Field>
  private let choices: [Choice<Value>]
  private let hint: String?
  private let notes: FieldNotes
  @Binding private var picked: Value?

  public init(
    _ field: Field, in scope: FormScope<Field>, _ choices: [Choice<Value>],
    picked: Binding<Value?>, hint: String? = nil, notes: FieldNotes = FieldNotes()
  ) {
    self.field = field
    self.scope = scope
    self.choices = choices
    self.hint = hint
    self.notes = notes
    _picked = picked
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: Space.step2) {
      FieldCaption(label: field.label, notes: notes)
        .accessibilityElement(children: .combine)
        .accessibilityHint(scope.form.messages[field] ?? hint ?? "")
        .accessibilityFocused(scope.reading, equals: .field(field))
      WrappingRows(gap: Space.step2) {
        ForEach(choices) { choice in
          ChoiceButton(choice: choice, isPicked: picked == choice.id, hasEdge: true) {
            scope.editing(field, $picked).wrappedValue = choice.id
          }
        }
      }
      FieldFooter(message: scope.form.messages[field], hint: hint)
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel(field.label)
  }
}

/// The answers of one filter, each with how many it leaves. It changes what is
/// in view at once, so it is not a form's field.
public struct FilterChips<Value: Hashable>: View {
  private let label: CopyKey
  private let choices: [Choice<Value>]
  @Binding private var picked: Value

  public init(_ label: CopyKey, _ choices: [Choice<Value>], picked: Binding<Value>) {
    self.label = label
    self.choices = choices
    _picked = picked
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: Space.step2) {
      MonoText(Forms(label.text), .small, in: Role.label).accessibilityAddTraits(.isHeader)
      WrappingRows(gap: Space.step2) {
        ForEach(choices) { choice in
          ChoiceButton(choice: choice, isPicked: picked == choice.id, hasEdge: true) {
            picked = choice.id
          }
        }
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel(label.text)
  }
}

/// Two to four short answers in one track, for a choice that acts as it changes.
/// Where they don't fit side by side they are two to a row, and one to a row
/// where two don't fit.
public struct Segmented<Value: Hashable>: View {
  private let label: CopyKey
  private let choices: [Choice<Value>]
  @Binding private var picked: Value

  public init(_ label: CopyKey, _ choices: [Choice<Value>], picked: Binding<Value>) {
    self.label = label
    self.choices = choices
    _picked = picked
  }

  public var body: some View {
    ViewThatFits(in: .horizontal) {
      row(choices)
      rows(of: 2)
      rows(of: 1)
    }
    .padding(Space.step1)
    .background(.role(Role.tint), in: .rect(cornerRadius: Height.target / 2 + Space.step1))
    .accessibilityElement(children: .contain)
    .accessibilityLabel(label.text)
  }

  private func rows(of count: Int) -> some View {
    let rows = stride(from: 0, to: choices.count, by: count).map { start in
      Array(choices[start ..< min(start + count, choices.count)])
    }
    return VStack(spacing: Space.step1) {
      ForEach(rows, id: \.first?.id) { choices in row(choices) }
    }
  }

  private func row(_ choices: [Choice<Value>]) -> some View {
    HStack(spacing: Space.step1) {
      ForEach(choices) { choice in
        ChoiceButton(choice: choice, isPicked: picked == choice.id, hasEdge: false) {
          picked = choice.id
        }
      }
    }
  }
}

struct ChoiceButton<Value: Hashable>: View {
  let choice: Choice<Value>
  let isPicked: Bool
  let hasEdge: Bool
  let pick: () -> Void

  var body: some View {
    Button(action: pick) {
      words
        .padding(.horizontal, Space.step3)
        .padding(.vertical, Space.step2)
        .frame(maxWidth: hasEdge ? nil : .infinity, minHeight: Height.target)
        .background { shape.fill(.role(.ink)).opacity(isPicked ? 1 : 0) }
        .overlay {
          if hasEdge, !isPicked {
            ControlEdge(shape: chip)
          }
        }
        .contentShape(shape)
    }
    .buttonStyle(.plain)
    .flips(with: isPicked)
    .accessibilityLabel(choice.said)
    .accessibilityAddTraits(isPicked ? .isSelected : [])
  }

  /// A capsule at one line. The ends of a taller capsule would cut into the
  /// corners of its words.
  private var chip: RoundedRectangle {
    RoundedRectangle(cornerRadius: Height.target / 2)
  }

  private var shape: AnyShape {
    hasEdge ? AnyShape(chip) : AnyShape(Capsule())
  }

  @ViewBuilder private var words: some View {
    if hasEdge {
      HStack(alignment: .firstTextBaseline, spacing: Space.step2) {
        Text(verbatim: choice.words.shown).lettered(TypeStep.body, isPicked ? .ground : .ink)
        if let count = choice.count {
          MonoText(Forms("\(count)"), .extraSmall, in: isPicked ? .ground : Role.label)
        }
      }
    } else {
      MonoText(choice.words, .small, in: isPicked ? .ground : Role.quiet)
        // It never breaks in a word, so the track knows when it has no room.
        .fixedSize(horizontal: true, vertical: false)
    }
  }
}

/// Items side by side on one baseline, on as many rows as they need.
public struct WrappingRows: Layout {
  private let gap: Double
  private let rowGap: Double

  /// `rowGap` is what is between the rows, where it is not what is between the
  /// items.
  public init(gap: Double, rowGap: Double? = nil) {
    self.gap = gap
    self.rowGap = rowGap ?? gap
  }

  public func sizeThatFits(
    proposal: ProposedViewSize, subviews: Subviews, cache _: inout Void
  ) -> CGSize {
    let rows = rows(of: subviews, in: proposal.width ?? .infinity)
    let heights = rows.map { $0.rise + $0.drop }
    let widths = rows.map { row in
      row.items.map(\.size.width).reduce(0, +) + gap * Double(row.items.count - 1)
    }
    return CGSize(
      width: widths.max() ?? 0,
      height: heights.reduce(0, +) + rowGap * Double(max(rows.count - 1, 0))
    )
  }

  public func placeSubviews(
    in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout Void
  ) {
    var top = bounds.minY
    for row in rows(of: subviews, in: bounds.width) {
      var leading = bounds.minX
      for item in row.items {
        item.view.place(
          at: CGPoint(x: leading, y: top + row.rise - item.baseline),
          proposal: ProposedViewSize(item.size)
        )
        leading += item.size.width + gap
      }
      top += row.rise + row.drop + rowGap
    }
  }

  /// No item is wider than the row, so a long one wraps its own words. It then
  /// measures as its longest line, so what it takes of the row is its width on
  /// one line: the next item would stand beside its first line.
  private func rows(of subviews: Subviews, in width: CGFloat) -> [Row] {
    let items = subviews.map { view in
      let size = view.dimensions(in: ProposedViewSize(width: width, height: nil))
      return Item(
        view: view, size: CGSize(width: size.width, height: size.height),
        baseline: size[VerticalAlignment.firstTextBaseline],
        taken: max(size.width, view.sizeThatFits(.unspecified).width)
      )
    }
    return Wrap.rows(of: items.map { Double($0.taken) }, in: width, gap: gap)
      .map { Row(items: Array(items[$0])) }
  }

  private struct Item {
    let view: LayoutSubview
    let size: CGSize
    let baseline: CGFloat
    let taken: CGFloat
  }

  private struct Row {
    let items: [Item]

    /// How far the row reaches above its baseline, and under it.
    var rise: CGFloat {
      items.map(\.baseline).max() ?? 0
    }

    var drop: CGFloat {
      items.map { $0.size.height - $0.baseline }.max() ?? 0
    }
  }
}
