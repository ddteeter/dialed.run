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

public extension TypeStep {
  /// The step in the display face and capitals, for the product's own button.
  var inDisplayCapitals: TypeStep {
    TypeStep(
      name: name, family: .display, size: size, lineHeight: lineHeight, tracking: tracking,
      isUppercase: true, relativeTo: relativeTo, largest: largest
    )
  }
}

/// A weight text is set in, by its number in the contract.
public struct FontWeight: Hashable, Sendable {
  public let value: Int
}

/// The font file that draws one weight, by PostScript name, and the one that
/// takes over while Bold Text is on.
public struct FontCut: Equatable, Sendable {
  public let resting: String
  public let boldText: String
}

public struct FontFamily: Equatable, Sendable {
  /// The contract's name for it.
  public let name: String
  let regular: FontCut
  let heavier: [FontWeight: FontCut]

  /// The font to draw with. A family with no cut at the weight is drawn in
  /// its regular one, since no weight is ever made up.
  public func fontName(_ weight: FontWeight, isBoldText: Bool) -> String {
    let cut = heavier[weight] ?? regular
    return isBoldText ? cut.boldText : cut.resting
  }
}

/// The system text styles the steps follow, by SwiftUI's names.
public enum TextStyle: String, CaseIterable, Sendable {
  case largeTitle, title2, title3, body
  case callout, subheadline, footnote, caption, caption2
}

/// The Dynamic Type sizes a step may stop at.
public enum LargestTextSize: String, CaseIterable, Sendable {
  case accessibility2
  case accessibility5
}
