public import DialedDomain

/// Something the runner finishes on the website before the app goes on (iOS-2
/// item 13). Each is one page there.
public enum Unfinished: String, CaseIterable, Sendable {
  case username
  case terms
  case setUp
  case leaving

  public var title: CopyKey {
    switch self {
    case .username: .gate(.nameTitle)
    case .terms: .gate(.termsTitle)
    case .setUp: .gate(.setUpTitle)
    case .leaving: .gate(.leavingTitle)
    }
  }

  public var why: CopyKey {
    switch self {
    case .username: .gate(.nameWhy)
    case .terms: .gate(.termsWhy)
    case .setUp: .gate(.setUpWhy)
    case .leaving: .gate(.leavingWhy)
    }
  }

  /// What the button that opens the page says.
  public var action: CopyKey {
    switch self {
    case .username: .gate(.nameTitle)
    case .terms: .gate(.termsOpen)
    case .setUp: .gate(.setUpTitle)
    case .leaving: .gate(.leavingOpen)
    }
  }

  public var page: WebPage {
    switch self {
    case .username: .username
    case .terms: .terms
    case .setUp: .setUp
    case .leaving: .leaving
    }
  }
}
