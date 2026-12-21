/// One step of the type scale. The steps themselves are generated from the
/// design contract (`Generated/Type.swift`), as every value here is.
public struct TypeStep: Equatable, Sendable {
  /// The contract's name for it.
  public let name: String
  public let family: FontFamily
  /// Points, at the default text size.
  public let size: Double
  /// A multiple of the size.
  public let lineHeight: Double
  /// A multiple of the size, so it scales with it.
  public let tracking: Double
  public let isUppercase: Bool
  /// The system text style it grows with.
  public let relativeTo: TextStyle
  /// The text size past which it stops growing.
  public let largest: LargestTextSize
}

public enum FontFamily: String, CaseIterable, Sendable {
  case display
  case text
  case mono
}

/// The system's text styles a step may follow, by SwiftUI's names.
public enum TextStyle: String, CaseIterable, Sendable {
  case largeTitle, title, title2, title3, headline, body
  case callout, subheadline, footnote, caption, caption2
}

/// The Dynamic Type sizes a step may stop at.
public enum LargestTextSize: String, CaseIterable, Sendable {
  case accessibility2
  case accessibility5
}
