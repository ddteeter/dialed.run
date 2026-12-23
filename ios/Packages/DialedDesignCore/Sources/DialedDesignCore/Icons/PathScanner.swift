/// Reads the letters and numbers of SVG path data, which may run together:
/// `1.5.5-2` is three numbers, and an arc's flags are one digit each.
struct PathScanner {
  private let characters: [Character]
  private(set) var offset = 0

  init(_ data: String) {
    characters = Array(data)
  }

  var error: PathError {
    PathError(offset: offset)
  }

  /// The next character that is not a separator, or nil at the end.
  mutating func peek() -> Character? {
    while offset < characters.count, characters[offset] == " " || characters[offset] == "," {
      offset += 1
    }
    return offset < characters.count ? characters[offset] : nil
  }

  mutating func letter() -> Character? {
    guard let next = peek(), next.isLetter else { return nil }
    offset += 1
    return next
  }

  mutating func flag() throws(PathError) -> Bool {
    guard let next = peek(), next == "0" || next == "1" else { throw error }
    offset += 1
    return next == "1"
  }

  mutating func number() throws(PathError) -> Double {
    let isSigned = peek() == "-"
    var end = isSigned ? offset + 1 : offset
    var hasPoint = false
    while end < characters.count {
      if characters[end] == ".", !hasPoint {
        hasPoint = true
      } else if !characters[end].isWholeNumber {
        break
      }
      end += 1
    }
    guard let value = Double(String(characters[offset ..< end])) else { throw error }
    offset = end
    return value
  }

  mutating func point() throws(PathError) -> PathPoint {
    let horizontal = try number()
    return try PathPoint(horizontal, number())
  }
}
