public import DialedDomain
public import DialedPlatform
public import Foundation
public import UserNotifications

/// iOS's notification centre. Make it before the app finishes launching, and
/// keep it: the centre holds its delegate weakly, and a tap that opened the
/// app is delivered once, at launch.
public final class SystemNotifications: NSObject, NotificationScheduler, NotificationAccess {
  /// iOS takes the words for hidden previews from a category, so there is
  /// one. It has no buttons.
  private static let category = "finishedRun"

  private let inbox: RouteInbox

  public init(inbox: RouteInbox) {
    self.inbox = inbox
    super.init()
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    center.setNotificationCategories([
      UNNotificationCategory(
        identifier: Self.category, actions: [], intentIdentifiers: [],
        hiddenPreviewsBodyPlaceholder: CopyKey.runs(.finishedHidden).text
      )
    ])
  }

  public func post(_ notification: LocalNotification) async {
    let content = UNMutableNotificationContent()
    content.title = notification.title.text
    content.body = notification.body.text
    content.sound = .default
    content.categoryIdentifier = Self.category
    content.userInfo = notification.payload
    let request = UNNotificationRequest(identifier: notification.id, content: content, trigger: nil)
    // A refusal costs the notification only: the run is in the list.
    try? await UNUserNotificationCenter.current().add(request)
  }

  public func withdraw(_ notification: LocalNotification) async {
    UNUserNotificationCenter.current()
      .removeDeliveredNotifications(withIdentifiers: [notification.id])
  }

  public func withdrawAll() async {
    UNUserNotificationCenter.current().removeAllDeliveredNotifications()
  }

  public func permission() async -> NotificationPermission {
    switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
    case .notDetermined: .notAsked
    case .denied: .denied
    default: .allowed
    }
  }

  public func ask() async throws {
    _ = try await UNUserNotificationCenter.current()
      .requestAuthorization(options: [.alert, .sound, .providesAppNotificationSettings])
  }
}

/// These answer through their completion handlers, on the thread iOS called
/// them on. The `async` forms may answer from another, which UIKit refuses.
extension SystemNotifications: UNUserNotificationCenterDelegate {
  /// Shown while the app is open too, since the run may be news there.
  public func userNotificationCenter(
    _: UNUserNotificationCenter, willPresent _: UNNotification,
    withCompletionHandler show: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    show([.banner, .list, .sound])
  }

  public func userNotificationCenter(
    _: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler finished: @escaping () -> Void
  ) {
    let payload = response.notification.request.content.userInfo as? [String: String]
    open(payload.flatMap(DeepLinkRoute.init(payload:)))
    finished()
  }

  public func userNotificationCenter(
    _: UNUserNotificationCenter, openSettingsFor _: UNNotification?
  ) {
    open(.notificationSettings)
  }

  private func open(_ route: DeepLinkRoute?) {
    guard let route else { return }
    Task { @MainActor [inbox] in inbox.open(route) }
  }
}
