public import DialedDomain

/// A row of the You tab that opens its page of the website (iOS-2 item 11).
public enum WebsiteRow: CaseIterable, Identifiable, Sendable {
  case runs
  case profile
  case settings
  case terms
  case privacy

  public var id: Self {
    self
  }

  public var name: CopyKey {
    switch self {
    case .runs: .you(.runs)
    case .profile: .you(.profile)
    case .settings: .you(.settings)
    case .terms: .you(.terms)
    case .privacy: .you(.privacy)
    }
  }

  /// What is there.
  public var what: CopyKey {
    switch self {
    case .runs: .you(.runsWhat)
    case .profile: .you(.profileWhat)
    case .settings: .you(.settingsWhat)
    case .terms: .you(.termsWhat)
    case .privacy: .you(.privacyWhat)
    }
  }

  public var page: WebPage {
    switch self {
    case .runs: .runs
    case .profile: .profile
    case .settings: .settings
    // `/account/terms` is where changed terms are accepted. This one is read.
    case .terms: .rules
    case .privacy: .privacy
    }
  }
}
