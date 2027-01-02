/// Which private paths are running. Two can overlap, and one can start again
/// before it ends, so each is counted.
public struct PrivateMarks: Sendable {
  /// The tag that marks a report as coming from a private path.
  public static let tag = "private_path"

  private var running: [PrivatePath: Int] = [:]

  public init() {}

  /// The tag's value now, or nil when no private path is running.
  public var value: String? {
    PrivatePath.allCases.first { running[$0] != nil }?.rawValue
  }

  public mutating func enter(_ path: PrivatePath) {
    running[path, default: 0] += 1
  }

  public mutating func leave(_ path: PrivatePath) {
    guard let count = running[path] else { return }
    running[path] = count == 1 ? nil : count - 1
  }
}
