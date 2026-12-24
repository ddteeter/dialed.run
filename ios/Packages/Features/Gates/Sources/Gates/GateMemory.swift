import Foundation

/// The last thing the gate said, so that a start shows it before the server
/// answers, and one with no signal does not let the runner past what is
/// unfinished.
struct GateMemory {
  private static let open = "open"

  private let word: KeptWord

  init(file: URL) {
    word = KeptWord(file: file)
  }

  /// Nothing when it was never kept.
  func read() -> RootModel.Screen? {
    guard let word = word.read() else { return nil }
    return word == Self.open ? .home : Unfinished(rawValue: word).map(RootModel.Screen.finishFirst)
  }

  func keep(_ unfinished: Unfinished?) {
    word.keep(unfinished?.rawValue ?? Self.open)
  }

  func forget() {
    word.forget()
  }
}
