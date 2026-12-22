public extension Glyph {
  /// The side of the square its path is drawn on.
  static let side: Double = 24

  /// The width of its line on that square, by the size the icon is drawn at
  /// after Dynamic Type, as `src/ui/icons.tsx` has it.
  static func strokeWidth(atSize size: Double) -> Double {
    if size >= 28 {
      return 2
    }
    return size >= 20 ? 1.75 : 1.5
  }
}
