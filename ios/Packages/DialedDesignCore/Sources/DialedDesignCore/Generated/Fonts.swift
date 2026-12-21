// Written by ios/scripts/design-gen. Do not edit.

/// The weights text is set in while Bold Text is off.
public enum FontWeight {
  public static let regular: Double = 400
  public static let semibold: Double = 600
  public static let bold: Double = 700
  public static let black: Double = 400

  static let contract: [String: Double] = [
    "regular": regular, "semibold": semibold, "bold": bold, "black": black
  ]
}

public extension FontFamily {
  /// What each weight becomes while Bold Text is on, by family. A family is
  /// set only in the weights it has here.
  static let boldText: [FontFamily: [Double: Double]] = [
    .display: [400: 400],
    .text: [400: 600, 600: 700, 700: 800],
    .mono: [400: 500]
  ]
}
