public import Foundation

/// A page of the website the app opens in a browser sheet.
public enum WebPage: String, CaseIterable, Identifiable, Sendable {
  case signUp = "/auth/signup"
  case forgotPassword = "/account/forgot"
  case privacy = "/privacy"
  case username = "/onboarding/handle"
  case terms = "/account/terms"
  /// Where the website sends a runner who has not finished setting up.
  case setUp = "/"
  case leaving = "/account/leaving"
  case addPiece = "/closet/new"
  case logRun = "/runs/new"
  case feed = "/feed"
  case call = "/call"
  case runs = "/runs"
  case profile = "/feed/me"
  case settings = "/onboarding/settings"
  /// The terms to read. `terms` is where changed ones are accepted.
  case rules = "/terms"

  public var id: String {
    rawValue
  }

  /// Where the page is on `website`. The browser sheet has a session of its
  /// own. These pages do not ask a visitor to log in: they go to the front page
  /// or fail (#2267). So they are reached through log-in, which sends on whoever
  /// is signed in.
  public func address(on website: URL) -> URL {
    switch self {
    case .leaving, .logRun, .runs, .setUp, .terms:
      website.appending(path: "/auth/login")
        .appending(queryItems: [URLQueryItem(name: "redirect", value: rawValue)])
    case .addPiece, .call, .feed, .forgotPassword, .privacy, .profile, .rules, .settings, .signUp,
         .username:
      website.appending(path: rawValue)
    }
  }
}
