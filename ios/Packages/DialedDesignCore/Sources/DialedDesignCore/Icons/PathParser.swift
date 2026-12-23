/// SVG path data as commands to draw: M, L, H, V, C, S, A and Z, absolute or
/// relative, which is all the brand's icons use. Anything else is an error.
struct PathParser {
  private var scanner: PathScanner
  private var commands: [PathCommand] = []
  /// Where the pen is, and where the shape it is drawing began.
  private var pen = PathPoint(0, 0)
  private var start = PathPoint(0, 0)
  /// The last curve's second control, which `S` mirrors.
  private var control: PathPoint?

  static func parse(_ data: String) throws(PathError) -> [PathCommand] {
    var parser = PathParser(scanner: PathScanner(data))
    while parser.scanner.peek() != nil {
      try parser.readCommand()
    }
    return parser.commands
  }

  private init(scanner: PathScanner) {
    self.scanner = scanner
  }

  /// One letter, and as many sets of numbers as follow it.
  private mutating func readCommand() throws(PathError) {
    let failure = scanner.error
    guard let letter = scanner.letter() else { throw failure }
    let name = letter.uppercased()
    // Path data begins with a move.
    guard name == "M" || !commands.isEmpty else { throw failure }
    if name == "Z" {
      commands.append(.close)
      pen = start
      control = nil
      return
    }
    var isFirst = true
    repeat {
      let origin = letter.isLowercase ? pen : PathPoint(0, 0)
      // More points after a move are lines.
      guard try draw(name == "M" && !isFirst ? "L" : name, from: origin) else { throw failure }
      isFirst = false
    } while scanner.peek().map {
      !$0.isLetter
    } ?? false
  }

  /// Draws one set of numbers, or answers false for a letter it does not know.
  private mutating func draw(_ name: String, from origin: PathPoint) throws(PathError) -> Bool {
    switch name {
    case "M":
      pen = try origin + scanner.point()
      start = pen
      control = nil
      commands.append(.move(pen))
    case "L": try line(to: origin + scanner.point())
    case "H": try line(to: PathPoint(origin.horizontal + scanner.number(), pen.vertical))
    case "V": try line(to: PathPoint(pen.horizontal, origin.vertical + scanner.number()))
    case "C": try curve(origin + scanner.point(), from: origin)
    case "S": try curve(control.map { pen * 2 - $0 } ?? pen, from: origin)
    case "A": try arc(from: origin)
    default: return false
    }
    return true
  }

  private mutating func line(to end: PathPoint) {
    commands.append(.line(end))
    pen = end
    control = nil
  }

  /// A curve whose first control is known, reading the rest of it.
  private mutating func curve(_ first: PathPoint, from origin: PathPoint) throws(PathError) {
    let second = try origin + scanner.point()
    pen = try origin + scanner.point()
    control = second
    commands.append(.curve(first, second, end: pen))
  }

  private mutating func arc(from origin: PathPoint) throws(PathError) {
    let failure = scanner.error
    let radii = try scanner.point()
    _ = try scanner.number()
    let isLarge = try scanner.flag()
    let isClockwise = try scanner.flag()
    let end = try origin + scanner.point()
    // Every arc in the brand's icons is part of a circle, so its turn means
    // nothing.
    guard radii.horizontal == radii.vertical, end != pen else { throw failure }
    let arc = CircleArc(
      from: pen, to: end, radius: radii.horizontal, isLarge: isLarge, isClockwise: isClockwise
    )
    commands += arc.curves
    pen = end
    control = nil
  }
}

public extension Glyph {
  /// What to draw, on a 24-point square.
  func commands() throws(PathError) -> [PathCommand] {
    try PathParser.parse(path)
  }
}
