import DialedDesignCore
import DialedDomain
import Testing

/// The one place that sees both packages: the measures name colours, and the
/// design contract holds them.
struct VerdictHueTests {
  @Test(arguments: Verdict.allCases)
  func `a verdict is drawn in the contract's roles`(verdict: Verdict) {
    for name in [verdict.hue.fill, verdict.hue.onFill, verdict.hue.text] {
      #expect(Role.named(name) != nil, "\(name)")
    }
  }
}
