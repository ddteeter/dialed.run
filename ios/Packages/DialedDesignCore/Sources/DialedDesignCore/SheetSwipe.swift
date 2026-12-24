/// A drag down a sheet, as the finger lifts.
public struct SheetSwipe: Equatable, Sendable {
  /// How far the drag's speed carries it on, in seconds.
  static let carry = 0.25

  let travel: Double
  let speed: Double
  let sink: Double

  /// Points the finger went down, its speed in points a second, and points the
  /// sheet went with it: none when the drag scrolled what the sheet holds.
  public init(travel: Double, speed: Double, sink: Double) {
    self.travel = travel
    self.speed = speed
    self.sink = sink
  }

  /// Whether it means to close a sheet this tall: it was heading past half.
  public func closes(height: Double) -> Bool {
    sink > 0 && travel + speed * Self.carry > height / 2
  }
}
