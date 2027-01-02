@testable import DialedCrashReporting
import Foundation
import SentrySwift
import Testing

/// What leaves the phone, read from the event as Sentry serialises it.
struct EventScrubTests {
  private static let app = "/private/var/containers/Bundle/Application/1F2E/Dialed.app/Dialed"
  private static let secret = "secret"

  @Test func `only listed keys leave the phone`() throws {
    let sent = try #require(Self.fullEvent().scrubbed()).serialize()
    #expect(Set(sent.keys) == [
      "event_id", "timestamp", "platform", "level", "release", "dist", "environment", "sdk",
      "contexts", "exception", "threads", "debug_meta"
    ])
  }

  @Test func `no text of ours or the runner's leaves the phone`() throws {
    let sent = try #require(Self.fullEvent().scrubbed()).serialize()
    let json = try #require(String(
      data: JSONSerialization.data(withJSONObject: sent), encoding: .utf8
    ))
    #expect(!json.contains(Self.secret))
    #expect(!json.contains("1F2E"))
  }

  @Test func `an error keeps its type, domain, code and stack`() throws {
    let sent = try #require(Self.fullEvent().scrubbed())
    let error = try #require(sent.exceptions?.first)
    #expect(error.type == "Dialed.Failure")
    #expect(error.mechanism?.meta?.error?.code == 7)
    #expect(error.stacktrace?.frames.first?.package == "Dialed")
    #expect(error.stacktrace?.frames.first?.instructionAddress == "0x1")
    #expect(sent.debugMeta?.first?.debugID == "uuid")
  }

  @Test func `events from marked paths are dropped`() {
    let event = Self.fullEvent()
    event.tags = ["private_path": "health"]
    #expect(event.scrubbed() == nil)
  }

  @Test func `crashes inside HealthKit are dropped`() {
    let event = Self.fullEvent()
    event.threads = [Self.thread(in: "/System/HealthKit.framework/HealthKit", crashed: true)]
    #expect(event.scrubbed() == nil)
  }

  @Test func `an idle HealthKit thread does not drop a crash elsewhere`() {
    let event = Self.fullEvent()
    event.threads = [
      Self.thread(in: Self.app, crashed: true),
      Self.thread(in: "/System/HealthKit.framework/HealthKit", crashed: false)
    ]
    #expect(event.scrubbed() != nil)
  }

  private static func stack(in image: String) -> SentryStacktrace {
    let frame = Frame()
    frame.package = image
    frame.instructionAddress = "0x1"
    frame.vars = ["name": secret]
    return SentryStacktrace(frames: [frame], registers: ["x0": secret])
  }

  private static func thread(in image: String, crashed: Bool) -> SentryThread {
    let thread = SentryThread(threadId: 1)
    thread.crashed = NSNumber(value: crashed)
    thread.stacktrace = stack(in: image)
    return thread
  }

  private static func exception() -> Exception {
    let mechanism = Mechanism(type: "NSError")
    mechanism.desc = secret
    mechanism.data = ["value": secret]
    mechanism.meta = MechanismContext()
    mechanism.meta?.error = SentryNSError(domain: "Dialed.Failure", code: 7)
    let exception = Exception(value: secret, type: "Dialed.Failure")
    exception.mechanism = mechanism
    exception.stacktrace = stack(in: app)
    return exception
  }

  /// An event with every field set.
  private static func fullEvent() -> Event {
    let event = Event(level: .error)
    event.message = SentryMessage(formatted: secret)
    event.logger = secret
    event.serverName = secret
    event.releaseName = "run.dialed.app@0.1.0+1"
    event.dist = "1"
    event.environment = "production"
    event.transaction = secret
    event.tags = ["other": secret]
    event.extra = ["value": secret]
    event.sdk = ["name": "sentry.cocoa"]
    event.modules = ["module": secret]
    event.fingerprint = [secret]
    event.user = User(userId: secret)
    event.context = ["os": ["name": "iOS", "rooted": secret], "culture": ["timezone": secret]]
    event.threads = [thread(in: app, crashed: true)]
    event.exceptions = [exception()]
    event.breadcrumbs = [Breadcrumb(level: .info, category: secret)]
    event.request = SentryRequest()
    event.request?.url = secret
    event.debugMeta = [image()]
    return event
  }

  private static func image() -> DebugMeta {
    let image = DebugMeta()
    image.debugID = "uuid"
    image.codeFile = app
    return image
  }
}
