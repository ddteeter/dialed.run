/// A move the contract names, for the surfaces `design/motion.js` gives it to.
/// These six are all there is: a surface that needs another is not designed.
public struct Move: Equatable, Sendable {
  public let seconds: Double
  public let curve: Curve

  /// A state that changes in place: a toggle, a pressed row.
  public static let flip = Move(seconds: MotionDuration.instant, curve: .snap)
  /// Something small arriving: a banner, a digit.
  public static let arrive = Move(seconds: MotionDuration.quick, curve: .snap)
  /// Anything leaving, which is faster than it came.
  public static let leave = Move(seconds: MotionDuration.quick, curve: .exit)
  /// A list finding its new order, or a step of a flow.
  public static let shift = Move(seconds: MotionDuration.move, curve: .snap)
  /// A row closing up after it is removed.
  public static let collapse = Move(seconds: MotionDuration.move, curve: .exit)
  /// The verdict locking, and the Call's reveal. Only these.
  public static let payoff = Move(seconds: MotionDuration.reveal, curve: .align)

  public static let all: [Move] = [.flip, .arrive, .leave, .shift, .collapse, .payoff]
}

/// A move as this runner sees it. With Reduce Motion on nothing travels: it is
/// in its place at once, and fades in over the shortest duration, never over
/// none, since the runner still has to see that something happened.
public struct MotionPlan: Equatable, Sendable {
  public let seconds: Double
  public let curve: Curve
  /// Points travelled, and zero when it only fades.
  public let travel: Double
  public let isFade: Bool

  public init(_ move: Move, travel: Double = 0, isReduced: Bool) {
    seconds = isReduced ? MotionDuration.instant : move.seconds
    curve = isReduced ? .snap : move.curve
    self.travel = isReduced ? 0 : travel
    isFade = isReduced
  }
}

public extension MotionStagger {
  /// How long a row of the Call's reveal waits its turn, in seconds. With
  /// Reduce Motion on they come together.
  static func delay(ofRow row: Int, isReduced: Bool) -> Double {
    isReduced ? 0 : Double(min(row, maxItems - 1)) * step
  }
}
