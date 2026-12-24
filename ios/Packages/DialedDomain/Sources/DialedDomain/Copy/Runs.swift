/// The words of a run on its way from Apple Health to the feed.
public enum RunsCopy: String, CaseIterable, Sendable {
  case finishedTitle = "What did you wear?"
  case finishedBody = "Your run is ready to log."
  case finishedHidden = "Run ready to log"
}

public extension CopyKey {
  static func runs(_ words: RunsCopy) -> CopyKey {
    CopyKey(words.rawValue)
  }
}
