import Foundation

/// The last thing the server said, so that a start shows it before the server
/// answers, and one with no signal does not let the runner past what is
/// unfinished.
struct GateMemory {
  private static let open = "open"

  let file: URL

  /// Nothing when it was never kept.
  func read() -> RootModel.Screen? {
    guard let word = try? String(contentsOf: file, encoding: .utf8) else { return nil }
    return word == Self.open ? .home : Unfinished(rawValue: word).map(RootModel.Screen.finishFirst)
  }

  /// A full phone keeps nothing, and the server is asked at each start anyway.
  func keep(_ unfinished: Unfinished?) {
    forget()
    try? FileManager.default.createDirectory(
      at: file.deletingLastPathComponent(), withIntermediateDirectories: true
    )
    try? (unfinished?.rawValue ?? Self.open).write(to: file, atomically: true, encoding: .utf8)
  }

  func forget() {
    try? FileManager.default.removeItem(at: file)
  }
}
