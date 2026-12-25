@testable import Dialed
import DialedDebugHooks
import DialedDomain
import Shell
import Testing

/// The hosted tier's smoke test: the app's composition root builds the
/// placeholder screen's model from a clean launch environment.
struct CompositionRootTests {
  @Test func `a clean launch has no debug settings`() {
    let root = CompositionRoot(environment: [:])
    #expect(root.debug.apiBaseURL == nil)
    #expect(root.debug.stubScenario == nil)
    #expect(root.debug.specimen == nil)
    #expect(!root.debug.isMotionReduced)
    #expect(root.debug.testSession == nil)
  }

  @Test func `a run can ask for Reduce Motion`() {
    #expect(DialedDebugHooks.configure([:], arguments: ["Dialed", "-reduceMotion"]).isMotionReduced)
  }

  @Test func `a journey's session reaches the debug settings`() {
    let root = CompositionRoot(environment: ["DIALED_TEST_SESSION": "seeded"])
    #expect(root.debug.testSession == "seeded")
  }

  @Test func `it builds the placeholder model`() {
    let model = CompositionRoot(environment: [:]).placeholderModel()
    #expect(model.screen == .placeholder)
  }
}
