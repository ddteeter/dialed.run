/// Who an entry was stored for. The raw value is the API's.
public enum Audience: String, CaseIterable, Sendable {
  case `private`
  case groups
  case runners
  case world

  /// The same audience as something the app may store again. Nothing can
  /// write `groups` yet, and `private` shows nobody who was not meant to see.
  public var writable: WritableAudience {
    WritableAudience(rawValue: rawValue) ?? .private
  }

  /// The word a runner reads for it.
  public var word: String {
    switch self {
    case .private: "private"
    case .groups: "groups"
    case .runners: "shared"
    case .world: "public"
    }
  }

  /// Whether a signed-in runner who does not know the author sees it.
  public var isSeenByStrangers: Bool {
    switch self {
    case .private, .groups: false
    case .runners, .world: true
    }
  }
}

/// Who the app may store an entry for.
public enum WritableAudience: String, CaseIterable, Sendable {
  case `private`
  case runners
  case world
}
