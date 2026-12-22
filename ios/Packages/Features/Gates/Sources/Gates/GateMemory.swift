import Foundation

/// The last thing the server said is unfinished, so that a start with no
/// signal does not let the runner past it.
struct GateMemory {
  let file: URL

  func read() -> Unfinished? {
    (try? String(contentsOf: file, encoding: .utf8)).flatMap(Unfinished.init)
  }

  /// A full phone keeps nothing, and the server is asked at each start anyway.
  func keep(_ unfinished: Unfinished?) {
    guard let unfinished else {
      try? FileManager.default.removeItem(at: file)
      return
    }
    try? FileManager.default.createDirectory(
      at: file.deletingLastPathComponent(), withIntermediateDirectories: true
    )
    try? unfinished.rawValue.write(to: file, atomically: true, encoding: .utf8)
  }
}
