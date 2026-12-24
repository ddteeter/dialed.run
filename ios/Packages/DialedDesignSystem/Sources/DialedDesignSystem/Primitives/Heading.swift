public import DialedDomain
public import SwiftUI
import DialedDesignCore

/// The only way to draw a heading, so that each is one to VoiceOver too.
public struct Heading: View {
  public enum Level: CaseIterable, Sendable {
    /// The screen's own title, one to a screen.
    case screen
    case section
    /// The small line over a list, in muted mono.
    case kicker
  }

  private let words: Forms
  private let level: Level

  public init(_ key: CopyKey, _ level: Level = .section) {
    self.init(Forms(key.text), level)
  }

  /// A heading that is not fixed copy, such as a garment's name.
  public init(_ words: Forms, _ level: Level = .section) {
    self.words = words
    self.level = level
  }

  public var body: some View {
    Text(verbatim: words.shown)
      .lettered(level.type, level.role)
      .accessibilityLabel(words.said)
      .accessibilityAddTraits(.isHeader)
      .accessibilityHeading(level.rank)
  }
}

private extension Heading.Level {
  var type: TypeStep {
    switch self {
    case .screen: TypeStep.title
    case .section: TypeStep.heading
    case .kicker: TypeStep.monoXs
    }
  }

  var role: Role {
    self == .kicker ? .muted : .ink
  }

  var rank: AccessibilityHeadingLevel {
    self == .screen ? .h1 : .h2
  }
}
