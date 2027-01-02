import DialedPlatform
import Testing

struct NoTelemetryTests {
  private struct Failure: Error {}

  @Test func `private work still runs and answers`() async {
    let telemetry = NoTelemetry()
    telemetry.report(Failure())
    #expect(await telemetry.privately(.health) { 7 } == 7)
  }

  @Test func `private work still throws`() async {
    await #expect(throws: Failure.self) {
      try await NoTelemetry().privately(.photos) { throw Failure() }
    }
  }
}
