/// How long a run took, in whole seconds.
public struct RunDuration: Equatable, Sendable {
  public let seconds: Int

  public init(seconds: Int) {
    self.seconds = seconds
  }

  private var hourPart: Int {
    seconds / 3600
  }

  private var minutePart: Int {
    seconds % 3600 / 60
  }

  private var secondPart: Int {
    seconds % 60
  }

  /// "51:38", and "1:03:41" from an hour. Never "07:05", which reads as a
  /// time of day.
  public var clock: String {
    let end = Wording.padded(secondPart)
    return hourPart == 0
      ? "\(minutePart):\(end)"
      : "\(hourPart):\(Wording.padded(minutePart)):\(end)"
  }

  /// "51 minutes 38 seconds". A part that is zero is left out, and nothing
  /// at all is "0 seconds".
  public var spoken: String {
    let said = [(hourPart, "hour"), (minutePart, "minute"), (secondPart, "second")]
      .filter { $0.0 != 0 }
      .map { Wording.counted($0.0, $0.1) }
    return said.isEmpty ? "0 seconds" : said.joined(separator: " ")
  }
}
