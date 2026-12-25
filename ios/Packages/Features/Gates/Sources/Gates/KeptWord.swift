import Foundation

/// One word of the server's kept on the phone, so that a start with no signal
/// still knows it.
struct KeptWord {
  let file: URL

  /// Nothing when it was never kept.
  func read() -> String? {
    try? String(contentsOf: file, encoding: .utf8)
  }

  /// A full phone keeps nothing, and the server is asked at each start anyway.
  func keep(_ word: String) {
    forget()
    try? FileManager.default.createDirectory(
      at: file.deletingLastPathComponent(), withIntermediateDirectories: true
    )
    try? word.write(to: file, atomically: true, encoding: .utf8)
  }

  func forget() {
    try? FileManager.default.removeItem(at: file)
  }
}
