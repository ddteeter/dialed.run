/// A measure both ways: as it is drawn, and as VoiceOver says it. A view
/// takes the pair, so it cannot draw one and forget the other.
public struct Forms: Equatable, Sendable {
  public let shown: String
  public let said: String

  public init(shown: String, said: String) {
    self.shown = shown
    self.said = said
  }

  /// Words that are said as they are drawn.
  public init(_ words: String) {
    self.init(shown: words, said: words)
  }
}

/// The words and signs every measure shares.
enum Wording {
  /// A drawn number: its minus is U+2212, never a hyphen.
  static func drawn(_ value: Int) -> String {
    value < 0 ? "\u{2212}\(value.magnitude)" : "\(value)"
  }

  /// "minus 3" for −3: a hyphen may be said as "dash".
  static func signed(_ value: Int) -> String {
    value < 0 ? "minus \(value.magnitude)" : "\(value)"
  }

  /// "33 degrees", "minus 4 degrees". No band's end and no offset is one
  /// degree, so there is no singular until a measure needs it.
  static func degrees(_ value: Int) -> String {
    "\(signed(value)) degrees"
  }

  /// "1 minute", "2 minutes".
  static func counted(_ count: Int, _ noun: String) -> String {
    "\(count) \(noun)\(count == 1 ? "" : "s")"
  }

  /// "05": two digits, for a clock's minutes and seconds.
  static func padded(_ value: Int) -> String {
    value < 10 ? "0\(value)" : "\(value)"
  }
}
