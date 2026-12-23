// Written by ios/scripts/design-gen. Do not edit.

/// How long a move takes, in seconds.
public enum MotionDuration {
  public static let instant: Double = 0.09
  public static let quick: Double = 0.14
  public static let move: Double = 0.22
  public static let reveal: Double = 0.32

  public static let contract: [String: Double] = [
    "instant": instant, "quick": quick, "move": move, "reveal": reveal
  ]
}

/// How far something moves as it comes or goes, in points.
public enum MotionTravel {
  public static let element: Double = 24
  public static let frame: Double = 8

  public static let contract: [String: Double] = [
    "element": element, "frame": frame
  ]
}

/// The dressing order's reveal, the one list whose rows come in turn.
public enum MotionStagger {
  /// Seconds between one row and the next.
  public static let step: Double = 0.03
  /// Rows after this many come together.
  public static let maxItems = 4
}

public extension Curve {
  static let snap = Curve(startX: 0.2, startY: 0, endX: 0, endY: 1)
  static let exit = Curve(startX: 0.4, startY: 0, endX: 1, endY: 1)
  static let align = Curve(startX: 0.6, startY: 0, endX: 0.2, endY: 1)
}

public extension Curve {
  static let contract: [String: Curve] = ["snap": .snap, "exit": .exit, "align": .align]
}

public extension Breathe {
  /// Brackets only, and linear. Under Reduce Motion it holds at `highOpacity`.
  static let loop = Breathe(cycle: 0.9, highOpacity: 1, lowOpacity: 0.35)
}
