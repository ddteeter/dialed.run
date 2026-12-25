public import DialedDomain

/// How a sheet may be left. The screen says which, as what it holds changes.
public enum SheetLeaving: Equatable, Sendable {
  /// Close and a swipe down both close it.
  case free
  /// Something would be lost, so Close and a swipe both ask this first (iOS-1
  /// item 7c; owner, 2026-12-22).
  case asks(CopyKey)
  /// Work that must be told about is on its way. Neither does anything.
  case waits
  /// The sheet's own buttons are the only way out: it has no Close, and a swipe
  /// does nothing (iOS-2 item 12).
  case ownButtons

  var question: CopyKey? {
    guard case let .asks(question) = self else { return nil }
    return question
  }
}
