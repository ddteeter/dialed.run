/// The words of what stands before the app: something to finish on the website
/// first, or a version that is too old (iOS-2 items 13 and 14).
public enum GateCopy: String, CaseIterable, Sendable {
  case nameTitle = "Pick a username"
  case nameWhy = "It's how other runners see you. Pick one on the website, then come back here."
  case termsTitle = "Our terms changed"
  case termsWhy = "Read them on the website and accept them to carry on."
  case termsOpen = "Read the terms"
  case setUpTitle = "Finish setting up"
  case setUpWhy = "A few questions on the website, so the Call knows how you run."
  case leavingTitle = "Keep your account?"
  case leavingWhy = "It's set to be deleted. You can still keep it, on the website."
  case leavingOpen = "Keep my account"
  case signOut = "Sign out"
  case updateTitle = "Update dialed.run"
  case updateWhy = "This version can't talk to the website any more. Get the new one from TestFlight."
  case updateOpen = "Open TestFlight"
}

public extension CopyKey {
  static func gate(_ words: GateCopy) -> CopyKey {
    CopyKey(words.rawValue)
  }
}
