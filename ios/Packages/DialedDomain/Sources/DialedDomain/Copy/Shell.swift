/// The words of the app's own frame.
public enum ShellCopy: String, CaseIterable, Sendable {
  case placeholderTitle = "dialed.run"
  /// The two halves of the wordmark, which are drawn in different colours.
  case brandName = "dialed"
  case brandSuffix = ".run"
  case tabFeed = "Feed"
  case tabCloset = "Closet"
  case tabCall = "Call"
  case tabYou = "You"
}

public extension CopyKey {
  static func shell(_ words: ShellCopy) -> CopyKey {
    CopyKey(words.rawValue)
  }
}
