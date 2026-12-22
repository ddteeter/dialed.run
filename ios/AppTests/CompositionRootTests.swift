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
  }

  @Test func `it builds the placeholder model`() {
    let model = CompositionRoot(environment: [:]).placeholderModel()
    #expect(model.screen == .placeholder)
  }
}
