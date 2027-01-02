import Auth
import Closet
@testable import Dialed
import DialedAdapters
import DialedDebugHooks
import DialedDesignCore
import DialedDomain
import DialedPlatform
import DialedRunStore
import Feed
import Foundation
import Gates
import Shell
import Testing

/// The hosted tier's smoke test: the app's composition root builds each
/// screen's model from a launch environment. One test at a time: they share the
/// app's defaults, where a start with nobody signed in turns the blur back on.
@Suite(.serialized)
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

  @Test func `a run can play the camera and the look for faces`() {
    let plain = DialedDebugHooks.configure([:], arguments: ["Dialed"])
    #expect(plain.camera() == nil && plain.faceDetector() == nil)
    let played = DialedDebugHooks.configure(
      [:], arguments: ["Dialed", "-FakeCamera", "photo", "-FakeFaces", "one"]
    )
    #expect(played.camera()?.isPresent == true)
    #expect(played.faceDetector() != nil)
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
    let account = Account(id: "stub", email: "dana@example.com", isEmailConfirmed: false)
    #expect(root.logInAgainModel(account, root: model).screen == .logInAgain)
    #expect(root.closetModel(root: model).screen == .closet)
    #expect(root.feedModel(root: model) { _ in } openTheCall: {}.screen == .feed)
    #expect(root.homeModel(root.homeVisits(root: model).visit, root: model).tab == .feed)
  }

  @MainActor
  @Test func `a piece is added in the units of the closet`() async throws {
    let root = CompositionRoot(environment: ["DIALED_STUB_SCENARIO": "closetEmpty"])
    let model = root.rootModel()
    let closet = root.closetModel(root: model)
    await closet.load()
    closet.add()
    let opened = try #require(closet.adding)
    let adding = root.addingPiece(opened, root: model)
    #expect(adding.form.units == opened.units)
    #expect(!adding.form.hasWork)
  }

  @MainActor
  @Test func `signing out of the tabs ends the session`() async throws {
    let root = CompositionRoot(environment: ["DIALED_STUB_SCENARIO": "closetEmpty"])
    #expect(try await root.sessions.token() != nil)
    let model = root.rootModel()
    await root.homeModel(root.homeVisits(root: model).visit, root: model).signOut()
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

  /// The scenario is one with something kept from an earlier start, and so with
  /// whose it is: a start that does not know that turns the blur back on.
  @MainActor
  @Test func `blur turned off stays off until nobody is signed in`() async {
    let preference = SystemBlurPreference()
    preference.remember(isBlurOn: false)
    defer { preference.remember(isBlurOn: true) }
    await CompositionRoot(environment: ["DIALED_STUB_SCENARIO": "closetOffTheShelf"]).rootModel().askAgain()
    #expect(!preference.isBlurOn())
    await CompositionRoot(environment: ["DIALED_STUB_SCENARIO": "signedOut"]).rootModel().askAgain()
    #expect(preference.isBlurOn())
  }

  /// Its folder is a new one, so nothing here is a real runner's. It never asks
  /// for Apple Health, whose sheet nobody would answer.
  @MainActor
  @Test func `the live app has all it needs to log a run`() async throws {
    let root = CompositionRoot(
      environment: ["DIALED_TEST_SESSION": "seeded", "API_BASE_URL": "http://localhost:1"]
    )
    let edges = try #require(root.runEdges)
    #expect(edges.health is RunnerHealth)
    #expect(edges.notifications is SystemNotifications)
    let model = root.rootModel()
    #expect(root.homeModel(root.homeVisits(root: model).visit, root: model).tab == .feed)
    await #expect(throws: (any Error).self) { try await edges.store.runs() }
    try await root.runs.signedIn(as: "dana")
    #expect(try await edges.store.runs().isEmpty)
    try await root.runs.hide()
    await #expect(throws: (any Error).self) { try await edges.store.runs() }
  }

  @MainActor
  @Test func `a stubbed start never reaches the simulator's own Apple Health`() throws {
    let plain = CompositionRoot(environment: ["DIALED_STUB_SCENARIO": "closetEmpty"])
    #expect(plain.runEdges == nil)
    let played = CompositionRoot(environment: ["DIALED_STUB_SCENARIO": "runsReady"])
    let edges = try #require(played.runEdges)
    #expect(!(edges.health is RunnerHealth))
    #expect(!(edges.notifications is SystemNotifications))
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

  @Test func `builds with no address report nothing`() {
    let root = CompositionRoot(environment: [:], info: ["SentryDSN": "https://"])
    #expect(root.telemetry is NoTelemetry)
  }

  @Test func `the test build has no address`() {
    #expect(CompositionRoot(environment: [:]).telemetry is NoTelemetry)
  }
}

@MainActor
private final class CountedWebsiteData: WebsiteData {
  private(set) var clears = 0

  func clear() async {
    clears += 1
  }
}
