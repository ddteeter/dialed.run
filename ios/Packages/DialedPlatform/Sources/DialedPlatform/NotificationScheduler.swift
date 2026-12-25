public import DialedDomain

/// Shows the app's own notifications.
public protocol NotificationScheduler: Sendable {
  /// Shows it at once, in place of any with the same id. Does nothing when
  /// the runner has turned notifications off.
  func post(_ notification: LocalNotification) async
  /// Takes it off the lock screen.
  func withdraw(_ notification: LocalNotification) async
  /// Takes all of the app's own off the lock screen.
  func withdrawAll() async
}

/// The runner's permission to show notifications.
public protocol NotificationAccess: Sendable {
  func permission() async -> NotificationPermission
  /// Shows Apple's question, once. Asking again after that shows nothing.
  func ask() async throws
}
