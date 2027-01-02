@testable import DialedCrashReporting
import SentrySwift
import Testing

/// Sentry's defaults are not ours: each of these is on, or could be turned
/// on, in a new version.
struct OptionsTests {
  private let options = Options.dialed(dsn: "https://key@o1.ingest.example.invalid/2")

  @Test func `crashes, hangs and terminations are reported`() {
    #expect(options.enableCrashHandler)
    #expect(options.enableAppHangTracking)
    #expect(options.enableWatchdogTerminationTracking)
  }

  @Test func `nothing about the runner or the screen is read`() {
    #expect(!options.sendDefaultPii)
    #expect(!options.attachScreenshot)
    #expect(!options.attachViewHierarchy)
    #expect(options.sessionReplay.sessionSampleRate == 0)
    #expect(options.sessionReplay.onErrorSampleRate == 0)
    #expect(!options.enableMemoryIntrospection)
    #expect(!options.enableAutoSessionTracking)
    #expect(!options.enableMetricKit)
  }

  @Test func `nothing is recorded along the way`() {
    #expect(options.maxBreadcrumbs == 0)
    #expect(!options.enableSwizzling)
    #expect(!options.enableAutoBreadcrumbTracking)
    #expect(!options.enableNetworkBreadcrumbs)
    #expect(!options.enableCaptureFailedRequests)
    #expect(!options.enableLogs)
    #expect(!options.enableMetrics)
    #expect(!options.isTracingEnabled)
    #expect(options.tracePropagationTargets.isEmpty)
  }

  @Test func `events go through the scrub`() throws {
    let beforeSend = try #require(options.beforeSend)
    let event = Event(level: .error)
    event.user = User(userId: "runner")
    #expect(beforeSend(event)?.user == nil)
    event.tags = ["private_path": "photos"]
    #expect(beforeSend(event) == nil)
  }
}
