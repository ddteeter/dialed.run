import Auth
import Closet
@testable import Dialed
import DialedDebugHooks
import DialedDesignCore
import DialedDomain
import DialedPlatform
import Foundation
import Gates
import Shell
import Testing

/// The hosted tier's smoke test: the app's composition root builds each
/// screen's model from a launch environment.
struct CompositionRootTests {
  @Test func `a clean launch is the real app on the real website`() {
    let root = CompositionRoot(environment: [:])
    #expect(root.debug.stubScenario == nil)
    #expect(root.debug.specimen == nil)
    #expect(!root.debug.isMotionReduced)
    #expect(root.debug.testSession == nil)
    #expect(root.website.absoluteString == "https://app.dialed.run")
    #expect(root.api.absoluteString == "https://api.dialed.run")
  }

  @Test func `a run can ask for Reduce Motion`() {
    #expect(DialedDebugHooks.configure([:], arguments: ["Dialed", "-reduceMotion"]).isMotionReduced)
  }

  @Test func `a journey starts signed in, on its own Worker`() async throws {
    let root = CompositionRoot(
      environment: ["DIALED_TEST_SESSION": "seeded", "API_BASE_URL": "http://localhost:8787"]
    )
    #expect(try await root.sessions.token()?.bearer == "seeded")
    #expect(root.website.absoluteString == "http://localhost:8787")
    #expect(root.api.absoluteString == "http://localhost:8787")
  }

  @MainActor
  @Test func `it builds each screen's model`() {
    let root = CompositionRoot(environment: ["DIALED_STUB_SCENARIO": "signedOut"])
    let model = root.rootModel()
    #expect(model.screen == .starting)
    #expect(root.signInModel().screen == .logIn)
    #expect(root.closetModel(root: model).screen == .closet)
    #expect(root.homeModel(root: model).tab == .closet)
  }

  @MainActor
  @Test func `signing out of the tabs ends the session`() async throws {
    let root = CompositionRoot(environment: ["DIALED_STUB_SCENARIO": "closetEmpty"])
    #expect(try await root.sessions.token() != nil)
    await root.homeModel(root: root.rootModel()).signOut()
    #expect(try await root.sessions.token() == nil)
  }

  @MainActor
  @Test func `the browser sheet's data goes with the rest of what is kept`() async {
    let data = CountedWebsiteData()
    let root = CompositionRoot(
      environment: ["DIALED_STUB_SCENARIO": "signedOut"], websiteData: data
    )
    await root.rootModel().askAgain()
    while root.websiteDoor.state != .open {
      await Task.yield()
    }
    #expect(data.clears == 1)
  }

  @MainActor
  @Test func `a sign-in screen does not wait for the browser sheet's data to go`() async {
    let root = CompositionRoot(environment: ["DIALED_STUB_SCENARIO": "websiteStaysShut"])
    let model = root.rootModel()
    await model.askAgain()
    #expect(model.screen == .logIn)
    #expect(root.websiteDoor.state == .waiting)
  }

  @MainActor
  @Test func `a stubbed start goes from the root to its screen`() async {
    let model = CompositionRoot(environment: ["DIALED_STUB_SCENARIO": "newTerms"]).rootModel()
    await model.askAgain()
    #expect(model.screen == .finishFirst(.terms))
  }

  @MainActor
  @Test func `a build knows its own version, and stops where it is too old`() async {
    let root = CompositionRoot(environment: ["DIALED_STUB_SCENARIO": "tooOld"])
    #expect(root.version != nil)
    let model = root.rootModel()
    await model.askAgain()
    #expect(model.screen == .update)
  }
}

@MainActor
private final class CountedWebsiteData: WebsiteData {
  private(set) var clears = 0

  func clear() async {
    clears += 1
  }
}
