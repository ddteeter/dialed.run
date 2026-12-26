/// A version as the App Store writes it, `1.4.2`, compared number by number.
public struct AppVersion: Sendable {
  private let parts: [Int]

  /// Nothing for anything but one to three whole numbers with dots between.
  public init?(_ text: String) {
    let parts = text.split(separator: ".", omittingEmptySubsequences: false).map { Int($0) }
    let whole = parts.compactMap(\.self).filter { $0 >= 0 }
    guard whole.count == parts.count, whole.count <= 3 else { return nil }
    self.parts = whole + Array(repeating: 0, count: 3 - whole.count)
  }

  /// Whether the server refuses to serve this version (D-255). It says so by
  /// naming a lowest version; naming none, or one that cannot be read, asks
  /// for no update.
  public func isTooOld(minimum: String?) -> Bool {
    guard let lowest = minimum.flatMap(AppVersion.init) else { return false }
    return parts.lexicographicallyPrecedes(lowest.parts)
  }
}
