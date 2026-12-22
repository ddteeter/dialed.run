/// A point on a glyph's 24-point square.
public struct PathPoint: Equatable, Sendable {
  public let horizontal: Double
  public let vertical: Double

  init(_ horizontal: Double, _ vertical: Double) {
    self.horizontal = horizontal
    self.vertical = vertical
  }

  static func + (one: PathPoint, other: PathPoint) -> PathPoint {
    PathPoint(one.horizontal + other.horizontal, one.vertical + other.vertical)
  }

  static func - (one: PathPoint, other: PathPoint) -> PathPoint {
    PathPoint(one.horizontal - other.horizontal, one.vertical - other.vertical)
  }

  static func * (point: PathPoint, scale: Double) -> PathPoint {
    PathPoint(point.horizontal * scale, point.vertical * scale)
  }
}

/// One step of a glyph's drawing. Every point is absolute, and an arc has
/// become curves, so a view only has to draw them.
public enum PathCommand: Equatable, Sendable {
  case move(PathPoint)
  case line(PathPoint)
  case curve(PathPoint, PathPoint, end: PathPoint)
  case close
}

/// Path data that cannot be drawn, and how far in it stops making sense.
public struct PathError: Error, Equatable {
  public let offset: Int
}
