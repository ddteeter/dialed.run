import DialedDesignCore
import Testing

struct PrimitiveTests {
  @Test func `a role is found by the contract's name for it`() {
    #expect(Role.named("teal") == .teal)
    #expect(Role.named("hairline-2") == .hairline2)
  }

  @Test func `the hatch starts in the corner and covers the block`() throws {
    let reaches = Stripes.reaches(across: 32, down: 12)
    #expect(try abs(#require(reaches.first) - 1.414) < 0.001)
    #expect(try #require(reaches.last) > 32 + 12 - 7.072)
    #expect(reaches.count == 7)
  }

  @Test func `stripes are two points on and three off`() {
    let reaches = Stripes.reaches(across: 100, down: 0)
    for (one, next) in zip(reaches, reaches.dropFirst()) {
      #expect(abs((next - one) / 2.0.squareRoot() - 5) < 0.001)
    }
    #expect(Stripes.width == 2)
  }

  @Test func `a wait shows after 300 milliseconds`() async {
    var asked: Duration?
    #expect(await SlowWait.passed { asked = $0 })
    #expect(asked == .milliseconds(300))
  }

  @Test func `the wait is a real one`() async {
    let clock = ContinuousClock()
    let start = clock.now
    #expect(await SlowWait.passed())
    #expect(clock.now - start >= .milliseconds(300))
  }

  @Test func `a wait that ends first never shows`() async {
    #expect(await SlowWait.passed { _ in throw CancellationError() } == false)
    let waiting = Task { await SlowWait.passed() }
    waiting.cancel()
    #expect(await waiting.value == false)
  }
}
