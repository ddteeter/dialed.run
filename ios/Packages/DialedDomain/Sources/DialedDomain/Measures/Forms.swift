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

  /// Several on one line: a dot is drawn between them, and a comma said.
  public init(joining parts: [Forms]) {
    self.init(
      shown: parts.map(\.shown).joined(separator: Self.mark),
      said: parts.map(\.said).joined(separator: ", ")
    )
  }

  /// A line as the parts it may be broken between. Each but the last ends in
  /// its dot, whose spaces are ones no line breaks at.
  public var drawnParts: [String] {
    let parts = shown.split(separator: Self.mark)
    let hardMark = Self.mark.replacing(" ", with: "\u{A0}")
    return parts.dropLast().map { $0 + hardMark } + parts.suffix(1).map(String.init)
  }

  /// What is drawn between the parts of a line.
  private static let mark = " · "

  /// A kind of piece or a starter's name, whose marks a voice would read out:
  /// "L/S crew" is said "long-sleeve crew", and `5" shorts` "5-inch shorts".
  public init(garment words: String) {
    self.init(
      shown: words,
      said: words.replacing("L/S", with: "long-sleeve")
        .replacing(/(\d)"/) { "\($0.1)-inch" }
    )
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

  /// "33 degrees", "minus 1 degree".
  static func degrees(_ value: Int) -> String {
    "\(signed(value)) degree\(value.magnitude == 1 ? "" : "s")"
  }

  /// "1 minute", "2 minutes".
  static func counted(_ count: Int, _ noun: String) -> String {
    "\(count) \(noun)\(count == 1 ? "" : "s")"
  }

  /// "6:04 AM", whatever the phone's own clock is set to.
  static func clock(_ hour: Int, _ minute: Int) -> String {
    let half = hour < 12 ? "AM" : "PM"
    return "\((hour + 11) % 12 + 1):\(padded(minute)) \(half)"
  }

  /// "05": two digits, for a clock's minutes and seconds.
  static func padded(_ value: Int) -> String {
    value < 10 ? "0\(value)" : "\(value)"
  }
}
