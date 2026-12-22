/// Whether a finger that let go meant to close what fills the screen.
public enum PullToClose {
  /// How far down it has to go, in points.
  static let reach = 120.0

  /// A pull counts when it went far enough, and more down than across, so a
  /// swipe to the next photo never closes.
  public static func closes(across: Double, down: Double) -> Bool {
    down >= reach && down > abs(across)
  }
}
