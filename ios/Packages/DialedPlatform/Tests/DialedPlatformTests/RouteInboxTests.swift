import DialedDomain
import DialedPlatform
import Foundation
import Testing

@MainActor
struct RouteInboxTests {
  private let inbox = RouteInbox()

  @Test func `a tap waits for a screen, and is taken once`() {
    let route = DeepLinkRoute.finishedRun(UUID())
    inbox.open(route)
    #expect(inbox.waiting == route)
    let first = inbox.take()
    let second = inbox.take()
    #expect(first == route)
    #expect(second == nil)
    #expect(inbox.waiting == nil)
  }

  @Test func `the latest tap is the one that counts`() {
    inbox.open(.finishedRun(UUID()))
    inbox.open(.notificationSettings)
    #expect(inbox.take() == .notificationSettings)
  }
}
