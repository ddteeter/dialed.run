import Foundation

/// Part of a circle, by its ends, as SVG writes one: the four arcs of a radius
/// through two points are told apart by the two flags.
struct CircleArc {
  private let end: PathPoint
  private let center: PathPoint
  private let radius: Double
  private let startAngle: Double
  /// Radians turned, clockwise on screen when positive.
  private let sweep: Double

  init(from start: PathPoint, to end: PathPoint, radius: Double, isLarge: Bool, isClockwise: Bool) {
    self.end = end
    let half = (end - start) * 0.5
    let halfChord = hypot(half.horizontal, half.vertical)
    // A radius too short to reach is made just long enough, as SVG says.
    self.radius = max(radius, halfChord)
    let rise = (self.radius * self.radius - halfChord * halfChord).squareRoot()
    let side = (isLarge == isClockwise ? 1 : -1) * rise / halfChord
    center = start + half + PathPoint(half.vertical, -half.horizontal) * side
    startAngle = atan2(start.vertical - center.vertical, start.horizontal - center.horizontal)
    let endAngle = atan2(end.vertical - center.vertical, end.horizontal - center.horizontal)
    let turn = (endAngle - startAngle).truncatingRemainder(dividingBy: 2 * .pi)
    let clockwise = turn < 0 ? turn + 2 * .pi : turn
    sweep = isClockwise ? clockwise : clockwise - 2 * .pi
  }

  /// The arc in curves of a quarter turn at most, each within a thousandth of
  /// the circle. The last ends on the point the path data gave.
  var curves: [PathCommand] {
    let count = max(1, Int((abs(sweep) / (.pi / 2) - 1e-9).rounded(.up)))
    let step = sweep / Double(count)
    let reach = 4 / 3 * tan(step / 4)
    return (0 ..< count).map { index in
      let from = startAngle + Double(index) * step
      let until = from + step
      let isLast = index == count - 1
      return .curve(
        point(at: from) + tangent(at: from) * reach,
        point(at: until) - tangent(at: until) * reach,
        end: isLast ? end : point(at: until)
      )
    }
  }

  private func point(at angle: Double) -> PathPoint {
    center + PathPoint(cos(angle), sin(angle)) * radius
  }

  private func tangent(at angle: Double) -> PathPoint {
    PathPoint(-sin(angle), cos(angle)) * radius
  }
}
