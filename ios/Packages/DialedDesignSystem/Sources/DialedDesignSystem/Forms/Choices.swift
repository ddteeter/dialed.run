public import DialedDesignCore
public import DialedDomain
public import SwiftUI

/// One answer of a group, and how it is drawn and said.
public struct Choice<Value: Hashable>: Identifiable {
  public let id: Value
  let words: Forms

  public init(_ value: Value, _ words: Forms) {
    id = value
    self.words = words
  }
}

/// A few answers, all in view, as chips that wrap. A chip is words, never a
/// swatch, and the picked one is ink: a hue means a verdict.
public struct ChoiceChips<Field: FormFieldName, Value: Hashable>: View {
  private let field: Field
  private let scope: FormScope<Field>
  private let choices: [Choice<Value>]
  private let hint: String?
  @Binding private var picked: Value?

  public init(
    _ field: Field, in scope: FormScope<Field>, _ choices: [Choice<Value>],
    picked: Binding<Value?>, hint: String? = nil
  ) {
    self.field = field
    self.scope = scope
    self.choices = choices
    self.hint = hint
    _picked = picked
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: Space.step2) {
      FieldCaption(label: field.label)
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

/// Two or three short answers in one track, for a setting that saves as it
/// changes.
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
    HStack(spacing: Space.step1) {
      ForEach(choices) { choice in
        ChoiceButton(choice: choice, isPicked: picked == choice.id, hasEdge: false) {
          picked = choice.id
        }
      }
    }
    .padding(Space.step1)
    .background(.role(Role.tint), in: .capsule)
    .accessibilityElement(children: .contain)
    .accessibilityLabel(label.text)
  }
}

private struct ChoiceButton<Value: Hashable>: View {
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
        .background { Capsule().fill(.role(.ink)).opacity(isPicked ? 1 : 0) }
        .overlay {
          if hasEdge, !isPicked {
            ControlEdge(shape: Capsule())
          }
        }
        .contentShape(.capsule)
    }
    .buttonStyle(.plain)
    .flips(with: isPicked)
    .accessibilityLabel(choice.words.said)
    .accessibilityAddTraits(isPicked ? .isSelected : [])
  }

  @ViewBuilder private var words: some View {
    if hasEdge {
      Text(verbatim: choice.words.shown).lettered(TypeStep.body, isPicked ? .ground : .ink)
    } else {
      MonoText(choice.words, .small, in: isPicked ? .ground : Role.quiet)
    }
  }
}

private struct WrappingRows: Layout {
  let gap: Double

  func sizeThatFits(
    proposal: ProposedViewSize, subviews: Subviews, cache _: inout Void
  ) -> CGSize {
    let width = proposal.width ?? .infinity
    let sizes = sizes(of: subviews, in: width)
    let rows = Wrap.rows(of: sizes.map { Double($0.width) }, in: width, gap: gap)
    let heights = rows.map { row in sizes[row].map(\.height).max() ?? 0 }
    let widest = rows.map { row in
      sizes[row].map(\.width).reduce(0, +) + gap * Double(row.count - 1)
    }.max()
    return CGSize(
      width: widest ?? 0,
      height: heights.reduce(0, +) + gap * Double(max(rows.count - 1, 0))
    )
  }

  func placeSubviews(
    in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout Void
  ) {
    let sizes = sizes(of: subviews, in: bounds.width)
    var top = bounds.minY
    for row in Wrap.rows(of: sizes.map { Double($0.width) }, in: bounds.width, gap: gap) {
      var leading = bounds.minX
      for index in row {
        subviews[index].place(
          at: CGPoint(x: leading, y: top), proposal: ProposedViewSize(sizes[index])
        )
        leading += sizes[index].width + gap
      }
      top += (sizes[row].map(\.height).max() ?? 0) + gap
    }
  }

  /// No item is wider than the row, so a long one wraps its own words.
  private func sizes(of subviews: Subviews, in width: CGFloat) -> [CGSize] {
    subviews.map { $0.sizeThatFits(ProposedViewSize(width: width, height: nil)) }
  }
}
