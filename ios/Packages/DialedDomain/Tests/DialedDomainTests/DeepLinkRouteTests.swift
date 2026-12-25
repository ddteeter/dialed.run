import DialedDomain
import Foundation
import Testing

struct DeepLinkRouteTests {
  private let workout = UUID()

  @Test func `a tap on the finished-run notification leads to that run`() {
    let notification = LocalNotification.finishedRun(workout)
    #expect(DeepLinkRoute(payload: notification.payload) == .finishedRun(workout))
  }

  @Test(arguments: [
    [:], ["finishedRun": "not a workout"], ["other": "E621E1F8-C36C-495A-93FC-0C247A3E6E5F"]
  ])
  func `a payload that is not one of ours leads nowhere`(payload: [String: String]) {
    #expect(DeepLinkRoute(payload: payload) == nil)
  }

  @Test func `a run with a kit opens at its verdict, and one without at the kit`() {
    #expect(LogStep(hasKit: true) == .verdict)
    #expect(LogStep(hasKit: false) == .attachKit)
  }

  @Test func `one workout has one notification, and two have two`() {
    let first = LocalNotification.finishedRun(workout)
    #expect(first.id == LocalNotification.finishedRun(workout).id)
    #expect(first.id != LocalNotification.finishedRun(UUID()).id)
  }

  @Test func `the notification says what was ruled, and nothing about the run`() {
    let notification = LocalNotification.finishedRun(workout)
    #expect(notification.title.text == "What did you wear?")
    #expect(notification.body.text == "Your run is ready to log.")
    #expect(CopyKey.runs(.finishedHidden).text == "Run ready to log")
  }
}

struct HealthSetupStepTests {
  @Test(arguments: [NotificationPermission.notAsked, .allowed, .denied])
  func `the first question is about Health`(notifications: NotificationPermission) {
    #expect(HealthSetupStep(health: .notAsked, notifications: notifications) == .health)
  }

  @Test func `then notifications, once`() {
    #expect(HealthSetupStep(health: .asked, notifications: .notAsked) == .notifications)
    #expect(HealthSetupStep(health: .asked, notifications: .allowed) == nil)
    #expect(HealthSetupStep(health: .asked, notifications: .denied) == nil)
  }

  @Test func `without Health there is nothing to ask`() {
    #expect(HealthSetupStep(health: .unavailable, notifications: .notAsked) == nil)
  }
}
