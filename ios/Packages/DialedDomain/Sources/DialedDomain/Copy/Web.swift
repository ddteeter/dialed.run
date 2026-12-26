/// What a page of the website says while it may not open yet.
public enum WebCopy: String, CaseIterable, Sendable {
  case gettingReady = "Getting the website ready."
  case notReady = "The website isn't ready yet. Try again in a moment."
}

public extension CopyKey {
  static func web(_ words: WebCopy) -> CopyKey {
    CopyKey(words.rawValue)
  }
}
