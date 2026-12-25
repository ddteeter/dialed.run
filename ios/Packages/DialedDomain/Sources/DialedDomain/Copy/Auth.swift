/// The words of signing in, which are the website's.
public enum AuthCopy: String, CaseIterable, Sendable {
  case promise = "Log what you wore. Know what to wear next."
  case logIn = "Log in"
  case loggingIn = "Logging in"
  case signedIn = "Signed in."
  case notSignedIn = "Not signed in"
  case email = "Email"
  case password = "Password"
  case forgot = "Forgot it?"
  case newHere = "New here?"
  case createAccount = "Create an account"
  case privacyPolicy = "Privacy policy"
  case enterEmail = "Enter your email address."
  case notAnEmail = "That does not look like an email address."
  case enterPassword = "Enter your password."
  case passwordTooLong = "Use at most 128 characters."
  case wrongPassword = "That password doesn't match this email."
  case tooManyTries = "Too many tries. Wait a minute, then try again."
  case connectionDropped = "Your connection dropped."
  case ourEndFailed = "Our end failed. Try again in a moment."
  case closed = "Account closed"
  case closedWhy = "This account was closed for breaking the community rules."
  case closedReply = "Think we got it wrong? Reply to the email we sent you."
  case closedAppeal = "Or write to desk@dialed.run."
}

public extension CopyKey {
  static func auth(_ words: AuthCopy) -> CopyKey {
    CopyKey(words.rawValue)
  }
}
