/// An easing curve, by its two control points.
public struct Curve: Equatable, Sendable {
  public let startX: Double
  public let startY: Double
  public let endX: Double
  public let endY: Double
}

/// The one motion that repeats: opacity, there and back.
public struct Breathe: Equatable, Sendable {
  /// Seconds for the whole cycle, so each way takes half.
  public let cycle: Double
  /// Where it starts and comes back to.
  public let highOpacity: Double
  public let lowOpacity: Double
}

/// Something the app answers with a tap of the phone, or pointedly does not.
public struct HapticEvent: Equatable, Sendable {
  public enum Feedback: String, CaseIterable, Sendable {
    case selection
    case success
    case silent = "none"
  }

  /// The contract's name for it.
  public let name: String
  public let feedback: Feedback
}
