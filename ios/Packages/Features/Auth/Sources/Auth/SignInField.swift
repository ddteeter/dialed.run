public import DialedDesignCore
import DialedDomain

/// The two lines of the sign-in form, by their names in the request.
public enum SignInField: String, FormFieldName {
  case email
  case password

  public var label: String {
    switch self {
    case .email: CopyKey.auth(.email).text
    case .password: CopyKey.auth(.password).text
    }
  }

  /// What to do about a value that was refused, by the server's code for it.
  func fix(_ code: String) -> String {
    let words: AuthCopy = switch (self, code) {
    case (.email, "too_small"): .enterEmail
    case (.email, _): .notAnEmail
    case (.password, Self.wrong): .wrongPassword
    case (.password, "too_big"): .passwordTooLong
    case (.password, _): .enterPassword
    }
    return CopyKey.auth(words).text
  }

  /// The code this form gives a password that is not the address's.
  static let wrong = "wrong"
}
