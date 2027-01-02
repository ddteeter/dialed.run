public import DialedDesignCore
public import DialedDomain
public import SwiftUI

/// A block the size of the content it stands for. It breathes, as every wait
/// does, and VoiceOver skips it.
public struct Skeleton: View {
  @ScaledMetric private var height: Double
  private let width: CGFloat?

  /// One line of text in a step, as wide as `width` or as the space it has.
  public init(_ step: TypeStep, width: Double? = nil) {
    self.width = width.map { CGFloat($0) }
    _height = ScaledMetric(
      wrappedValue: step.size * step.lineHeight, relativeTo: Font.TextStyle(step.relativeTo)
    )
  }

  public var body: some View {
    RoundedRectangle(cornerRadius: Radius.tight)
      .fill(.role(.hairline))
      .frame(width: width, height: height)
      .breathes()
      .accessibilityHidden(true)
  }
}

/// The label of what was pressed. Once its screen has been loading for a
/// while, brackets breathe round it (X3). It keeps its width, so nothing beside
/// it moves, and is said the same way throughout.
///
/// One that `hangs` has its brackets in the margins, so that it still starts
/// where the lines over and under it do. At an accessibility text size a bracket
/// is wider than the margin and would cross the screen's edge, so there it stands
/// beside the words (#2594). It draws the words as it is given them, so one in
/// capitals is given `step`.
public struct SlowLabel: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var isSlow = false
  private let label: Forms
  private let isLoading: Bool
  private let hangs: Bool
  private let step: TypeStep

  public init(
    _ label: Forms, isLoading: Bool, hangs: Bool = false, in step: TypeStep = .body
  ) {
    self.label = label
    self.step = step
    self.isLoading = isLoading
    self.hangs = hangs
  }

  public var body: some View {
    bracketed
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(label.said)
      .task(id: isLoading) {
        isSlow = false
        guard isLoading, await SlowWait.passed() else { return }
        isSlow = true
      }
  }

  @ViewBuilder private var bracketed: some View {
    if hangs, !typeSize.isAccessibilitySize {
      words
        .overlay(alignment: .topLeading) {
          bracket("[").fixedSize().alignmentGuide(.leading) { $0[.trailing] }
        }
        .overlay(alignment: .bottomTrailing) {
          bracket("]").fixedSize().alignmentGuide(.trailing) { $0[.leading] }
        }
    } else {
      // Each on its own end of the words, which may take several lines.
      HStack(alignment: .lastTextBaseline, spacing: 0) {
        HStack(alignment: .firstTextBaseline, spacing: 0) {
          bracket("[")
          words
        }
        bracket("]")
      }
    }
  }

  private var words: Text {
    Text(verbatim: step.drawn(label.shown))
  }

  /// Until it is slow this only keeps its place: at no opacity, Apple's audit
  /// still finds a bracket now and then (#2547).
  @ViewBuilder
  private func bracket(_ side: String) -> some View {
    if isSlow {
      Text(verbatim: side).breathes()
    } else {
      Text(verbatim: side).hidden()
    }
  }
}

/// Words for something being looked for now, between brackets that breathe
/// (X3).
public struct BreathingLabel: View {
  private let words: CopyKey

  public init(_ words: CopyKey) {
    self.words = words
  }

  public var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 0) {
      bracket("[")
      Text(verbatim: words.text)
      bracket("]")
    }
    .lettered(TypeStep.body, .ink, .semibold)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(words.text)
  }

  private func bracket(_ side: String) -> some View {
    Text(verbatim: side).breathes()
  }
}
