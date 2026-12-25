/// Items that run on to a new row when a row is full, as words do.
public enum Wrap {
  /// Which items share a row. One wider than the row has it to itself.
  public static func rows(of widths: [Double], in width: Double, gap: Double) -> [Range<Int>] {
    var rows: [Range<Int>] = []
    var start = 0
    var end = 0.0
    for (index, item) in widths.enumerated() {
      if index > start, end + gap + item > width {
        rows.append(start ..< index)
        start = index
      }
      end = index == start ? item : end + gap + item
    }
    return widths.isEmpty ? [] : rows + [start ..< widths.count]
  }
}
