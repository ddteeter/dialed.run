@testable import DialedDesignCore
import Foundation
import Testing

/// The brand's path data, read as SVG reads it (DES-08).
struct PathParserTests {
  @Test func `absolute and relative commands end where SVG says`() throws {
    let absolute = try PathParser.parse("M2 3L5 7H9V1C1 2 3 4 5 6Z")
    let relative = try PathParser.parse("m2 3l3 4h4v-6c-8 1-6 3-4 5z")
    #expect(absolute == relative)
    #expect(absolute == [
      .move(at(2, 3)), .line(at(5, 7)), .line(at(9, 7)), .line(at(9, 1)),
      .curve(at(1, 2), at(3, 4), end: at(5, 6)), .close
    ])
  }

  @Test func `numbers run together, and points repeat the command before them`() throws {
    #expect(try PathParser.parse("M1.5.5-2,3 4 5") == [
      .move(at(1.5, 0.5)), .line(at(-2, 3)), .line(at(4, 5))
    ])
    #expect(try PathParser.parse("m1 1 1 1h1 1") == [
      .move(at(1, 1)), .line(at(2, 2)), .line(at(3, 2)), .line(at(4, 2))
    ])
  }

  @Test func `closing goes back to where the shape began`() throws {
    #expect(try PathParser.parse("M2 3h4zl1 1").last == .line(at(3, 4)))
  }

  @Test func `a smooth curve mirrors the control before it, or starts from the pen`() throws {
    #expect(try PathParser.parse("M0 0C1 2 3 4 5 5s3 1 4 4").last == .curve(at(7, 6), at(8, 6), end: at(9, 9)))
    #expect(try PathParser.parse("M0 0C1 2 3 4 5 5S8 6 9 9").last == .curve(at(7, 6), at(8, 6), end: at(9, 9)))
    for broken in ["M1 1S8 6 9 9", "M9 9L1 1S8 6 9 9", "M1 1C2 2 3 3 4 4ZS8 6 9 9", "M9 9C2 2 3 3 4 4M1 1S8 6 9 9"] {
      #expect(try PathParser.parse(broken).last == .curve(at(1, 1), at(8, 6), end: at(9, 9)), "\(broken)")
    }
    #expect(try PathParser.parse("M1 1C2 2 3 3 4 4A1 1 0 0 1 6 4S8 6 9 9").last
      == .curve(at(6, 4), at(8, 6), end: at(9, 9)))
  }

  /// The four arcs of radius 5 from (0, 0) to (6, 0): their centres are 4
  /// above (negative, as on screen) or below the middle, and the flags say which, and which way round.
  @Test(arguments: [
    ("a5 5 0 006 0", -4.0, 1.0), ("a5 5 0 016 0", 4, -1),
    ("a5 5 0 106 0", 4, 9), ("a5 5 0 116 0", -4, -9)
  ])
  func `an arc's flags choose its circle, however tightly they are written`(
    arc: String, center: Double, middle: Double
  ) throws {
    let points = try sampled(PathParser.parse("M0 0" + arc), from: at(0, 0))
    #expect(points.last == at(6, 0))
    for point in points {
      #expect(abs(hypot(point.horizontal - 3, point.vertical - center) - 5) < 0.002)
    }
    let furthest = points.max { abs($0.vertical) < abs($1.vertical) }?.vertical ?? 0
    #expect(abs(furthest - middle) < 0.01)
  }

  @Test func `an arc turns a quarter at most in each curve`() throws {
    #expect(try PathParser.parse("M0 0a4 4 0 100 8").count == 3)
    #expect(try PathParser.parse("M0 0a4 4 0 014 4").count == 2)
  }

  @Test func `a radius too short to reach is stretched to a half circle`() throws {
    let points = try sampled(PathParser.parse("M0 0A1 1 0 0 1 6 0"), from: at(0, 0))
    #expect(abs((points.map(\.vertical).min() ?? 0) + 3) < 0.01)
  }

  @Test(arguments: [
    ("L1 1", 0), ("1 1", 0), ("M1", 2), ("M1 1Q2 2 3 3", 4), ("M1 1a1 2 0 001 1", 5),
    ("M1 1a1 1 0 201 1", 11), ("M1 1a1 1 0 000 0", 5), ("M1 1-", 4), ("M1 1Z2", 5)
  ])
  func `data it cannot draw is an error, with its place`(data: String, offset: Int) {
    #expect(throws: PathError(offset: offset)) { try PathParser.parse(data) }
  }

  @Test func `no data is nothing to draw`() throws {
    #expect(try PathParser.parse(" ") == [])
  }

  @Test(arguments: Glyph.all)
  func `every glyph can be drawn, with its line inside the square`(glyph: Glyph) throws {
    let commands = try glyph.commands()
    let points = sampled(commands, from: at(12, 12))
    #expect(points.count > 1)
    // The widest line is 2 on that square, so 1 each side.
    #expect(points.allSatisfy { (1 ... 23).contains($0.horizontal) && (1 ... 23).contains($0.vertical) })
  }

  @Test(arguments: [(16.0, 1.5), (19.9, 1.5), (20, 1.75), (27.9, 1.75), (28, 2), (60, 2)])
  func `the line widens with the size`(size: Double, width: Double) {
    #expect(Glyph.strokeWidth(atSize: size) == width)
  }

  private func at(_ horizontal: Double, _ vertical: Double) -> PathPoint {
    PathPoint(horizontal, vertical)
  }

  /// Points along what the commands draw.
  private func sampled(_ commands: [PathCommand], from start: PathPoint) -> [PathPoint] {
    var pen = start
    var points: [PathPoint] = []
    for command in commands {
      switch command {
      case let .move(end), let .line(end):
        points.append(end)
        pen = end
      case let .curve(first, second, end):
        for step in 1 ... 8 {
          let part = Double(step) / 8, rest = 1 - part
          points.append(pen * (rest * rest * rest) + first * (3 * rest * rest * part)
            + second * (3 * rest * part * part) + end * (part * part * part))
        }
        pen = end
      case .close: break
      }
    }
    return points
  }
}
