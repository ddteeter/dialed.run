/// What the website asks a runner to finish before anything else.
public enum AccountGate: Equatable, Sendable {
  /// Their account is set to be deleted.
  case leaving
  case needsTerms
  /// A moderator took their username away.
  case renamed
  case needsHandle
  /// Nothing, or something this build does not know.
  case open
}
