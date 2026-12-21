/// One of the brand's icons, as SVG path data on a 24-point square. It is
/// stroked, never filled.
public struct Glyph: Equatable, Sendable {
  /// The contract's name for it.
  public let name: String
  public let path: String
}
