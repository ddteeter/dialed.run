/// Whether a photo counts as zoomed, when a drag moves it and a pull does not
/// close it.
public enum PhotoZoom {
  /// It counts as soon as it is larger than it was drawn, so a pull made while
  /// the zoom settles does not close it. One that shrinks back stops counting
  /// when the fingers lift, not in the middle of their pinch, and without a
  /// wait for the settling.
  public static func counts(
    at scale: Double, over smallest: Double, before: Bool, isPinching: Bool
  ) -> Bool {
    scale > smallest || (before && isPinching)
  }
}
