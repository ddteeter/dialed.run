public import DialedDomain
public import SwiftUI
import DialedDesignCore

/// A ruled list's row that opens a page of the website: its name, what is
/// there if that needs saying, and the arrow. All of it answers a tap (iOS-1
/// item 10e, iOS-2 item 11).
public struct WebRow: View {
  private let name: CopyKey
  private let what: CopyKey?
  private let action: () -> Void

  public init(_ name: CopyKey, _ what: CopyKey? = nil, action: @escaping () -> Void) {
    self.name = name
    self.what = what
    self.action = action
  }

  public var body: some View {
    Button(action: action) {
      RowLayout(name, what) {
        Icon(.openWeb, size: 18, beside: TypeStep.body)
          .foregroundStyle(.role(.muted))
      }
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(name.openingTheWeb)
    .accessibilityHint(what?.text ?? "")
  }
}

/// A ruled list's row that does something: only its verb answers a tap, and is
/// heard with what it acts on (round 55, item 182.2).
public struct ActionRow: View {
  @Environment(\.dynamicTypeSize) private var size
  private let name: CopyKey
  private let words: ButtonWords
  private let isWorking: Bool
  private let action: () -> Void

  public init(
    _ name: CopyKey, _ words: ButtonWords, isWorking: Bool,
    action: @escaping () -> Void
  ) {
    self.name = name
    self.words = words
    self.isWorking = isWorking
    self.action = action
  }

  public var body: some View {
    RowLayout(name, nil) {
      Button(action: action) {
        WorkingLabel(words: words, isWorking: isWorking, alignment: edge)
          .lettered(TypeStep.body, .coldText, .bold)
          .frame(minWidth: Height.target, minHeight: Height.target, alignment: edge)
          .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityLabel(said)
    }
  }

  /// The row's own edge: its end, or its start once the verb is under the name.
  private var edge: Alignment {
    size.isAccessibilitySize ? .leading : .trailing
  }

  private var said: String {
    "\((isWorking ? words.working : words.resting).text), \(name.text)"
  }
}

/// A row's two lines and what ends it, which goes under them where the text is
/// too large to share a line.
private struct RowLayout<End: View>: View {
  @Environment(\.dynamicTypeSize) private var size
  private let name: CopyKey
  private let what: CopyKey?
  private let end: End

  init(_ name: CopyKey, _ what: CopyKey?, @ViewBuilder end: () -> End) {
    self.name = name
    self.what = what
    self.end = end()
  }

  var body: some View {
    layout {
      VStack(alignment: .leading, spacing: Space.step1) {
        Text(verbatim: name.text).lettered(TypeStep.body, .ink, .semibold)
        if let what {
          Words(what, .small, in: .muted)
        }
      }
      .multilineTextAlignment(.leading)
      .frame(maxWidth: .infinity, alignment: .leading)
      end
    }
    .padding(.vertical, Space.step3)
  }

  private var layout: AnyLayout {
    size.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: Space.step2))
      : AnyLayout(HStackLayout(spacing: Space.step3))
  }
}
