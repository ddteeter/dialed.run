/// The words of the You tab's list (iOS-2 item 11).
public enum YouCopy: String, CaseIterable, Sendable {
  case onTheWebsite = "On the website"
  case runs = "Your runs"
  case runsWhat = "Every run you've logged"
  case profile = "Your profile"
  case profileWhat = "What other runners see"
  case settings = "Settings"
  case settingsWhat = "Account, units, city, privacy, notifications"
  case terms = "Terms"
  case termsWhat = "The rules for using dialed.run"
  case privacy = "Privacy policy"
  case privacyWhat = "What we keep, and who sees it"
  case signOut = "Sign out"
  case signingOut = "Signing out"
  case stillSignedIn = "Still signed in"
  case thisPhone = "On this iPhone"
}

public extension CopyKey {
  static func you(_ words: YouCopy) -> CopyKey {
    CopyKey(words.rawValue)
  }
}
