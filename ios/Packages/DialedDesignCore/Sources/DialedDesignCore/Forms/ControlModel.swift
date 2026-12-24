/// Why a control's action changed nothing.
public struct ControlFailure: Equatable, Sendable {
  /// The cause, in one sentence.
  public let cause: String
  /// Whether pressing again could work. It cannot where the server refused.
  public let canRetry: Bool
}

/// A control that acts at once, outside a form: Useful, Follow, Unblock. It
/// waits for the server and shows nothing done until it is. A failure stays
/// until the next attempt.
public struct ControlModel: Equatable, Sendable {
  public private(set) var isSending = false
  public private(set) var failure: ControlFailure?
  /// How many attempts have failed, so that each is said, even one like the
  /// last.
  public private(set) var failures = 0

  public init() {}

  /// Starts the action. False when one is on its way already, and the caller
  /// then sends nothing: the control is never disabled.
  public mutating func begin() -> Bool {
    if isSending {
      return false
    }
    isSending = true
    failure = nil
    return true
  }

  /// It worked, or the app's root answers what happened.
  public mutating func finish() {
    isSending = false
  }

  public mutating func fail(because cause: String, canRetry: Bool = true) {
    isSending = false
    failure = ControlFailure(cause: cause, canRetry: canRetry)
    failures += 1
  }
}
