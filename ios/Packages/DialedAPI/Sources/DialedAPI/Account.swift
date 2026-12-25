/// Who is signed in.
public struct Account: Equatable, Sendable {
  public let id: String
  public let email: String
  /// Until it is, writes others can see are refused.
  public let isEmailConfirmed: Bool

  public init(id: String, email: String, isEmailConfirmed: Bool) {
    self.id = id
    self.email = email
    self.isEmailConfirmed = isEmailConfirmed
  }
}
