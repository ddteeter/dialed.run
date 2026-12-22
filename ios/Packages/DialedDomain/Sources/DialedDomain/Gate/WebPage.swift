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

  public var id: String {
    rawValue
  }
}
