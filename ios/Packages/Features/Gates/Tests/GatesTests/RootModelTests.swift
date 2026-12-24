import DialedDomain
import DialedPlatform
import DialedTestSupport
import Foundation
import Gates
import Synchronization
import Testing

/// Answers as told. Signing out ends the session, as the client does.
private final class ToldGate: GateService {
  private struct State {
    var gate: Result<AccountGate, any Error> = .success(.open)
    var needsOnboarding = false
    var during: (@Sendable () async -> Void)?
  }

  private let state = Mutex(State())
  private let sessions: SessionStore

  init(_ sessions: SessionStore) {
    self.sessions = sessions
  }

  func answer(_ gate: AccountGate, needsOnboarding: Bool = false) {
    state.withLock { state in
      state.gate = .success(gate)
      state.needsOnboarding = needsOnboarding
    }
  }

  func fail() {
    state.withLock { $0.gate = .failure(CancellationError()) }
  }

  func during(_ work: (@Sendable () async -> Void)?) {
    state.withLock { $0.during = work }
  }

  func accountGate() async throws -> AccountGate {
    let (gate, during) = state.withLock { ($0.gate, $0.during) }
    await during?()
    return try gate.get()
  }

  func needsOnboarding() async throws -> Bool {
    state.withLock(\.needsOnboarding)
  }

  func signOut() async throws {
    try await sessions.signOut()
  }
}

@MainActor
final class RootModelTests {
  private let keychain = MemoryKeychain()
  private let sessions: SessionStore
  private let service: ToldGate
  private let memory = FileManager.default.temporaryDirectory
    .appending(path: UUID().uuidString).appending(path: "gate")
  private let forgotten = Counter()

  init() {
    sessions = SessionStore(keychain: keychain)
    service = ToldGate(sessions)
  }

  deinit {
    try? FileManager.default.removeItem(at: memory.deletingLastPathComponent())
  }

  private func root() -> RootModel {
    RootModel(sessions: sessions, service: service, memory: memory) { [forgotten] in
      forgotten.add()
    }
  }

  private func signIn(_ bearer: String = "one") async throws {
    try await sessions.signIn(#require(SessionToken(bearer)))
  }

  /// A new start of the app, with someone signed in before it.
  private func started() async throws -> RootModel {
    let earlier = SessionStore(keychain: keychain)
    try await earlier.signIn(#require(SessionToken("one")))
    let root = root()
    await root.askAgain()
    return root
  }

  /// Runs the app's loop until it shows `screen`.
  private func run(_ root: RootModel, until screen: RootModel.Screen) async {
    let loop = Task { await root.run() }
    while root.screen != screen {
      await Task.yield()
    }
    loop.cancel()
    await loop.value
  }

  /// Holds the next answers of the gate, each as it was when it was asked,
  /// until the one returned is finished.
  private func hold() -> AsyncStream<Void>.Continuation {
    let (held, release) = AsyncStream<Void>.makeStream()
    service.during { for await _ in held {} }
    return release
  }

  /// Lets what was started get as far as it can.
  private func settle() async {
    for _ in 0 ..< 1000 {
      await Task.yield()
    }
  }

  @Test func `nothing is shown before it is known who is signed in`() {
    #expect(root().screen == .starting)
  }

  @Test func `with nobody signed in it is sign-in, with nothing kept`() async {
    let root = root()
    await root.askAgain()
    #expect(root.screen == .logIn)
    #expect(forgotten.count == 1)
    await root.askAgain()
    #expect(root.screen == .logIn)
    #expect(forgotten.count == 1)
  }

  @Test func `a phone not yet unlocked shows nothing, and is asked again`() async {
    keychain.fail(with: KeychainError(status: -25308))
    let root = root()
    await root.askAgain()
    #expect(root.screen == .starting)
    #expect(forgotten.count == 0)
    keychain.fail(with: nil)
    await root.askAgain()
    #expect(root.screen == .logIn)
  }

  @Test(arguments: [
    (AccountGate.leaving, Unfinished.leaving), (.needsTerms, .terms),
    (.needsHandle, .username), (.renamed, .username)
  ])
  func `what is unfinished comes first`(gate: AccountGate, unfinished: Unfinished) async throws {
    service.answer(gate)
    #expect(try await started().screen == .finishFirst(unfinished))
  }

  @Test func `setting up is asked for last, then the app is shown`() async throws {
    service.answer(.open, needsOnboarding: true)
    let root = try await started()
    #expect(root.screen == .finishFirst(.setUp))
    service.answer(.open)
    await root.askAgain()
    #expect(root.screen == .home)
    #expect(forgotten.count == 0)
  }

  @Test func `with no signal a start shows what the server last said`() async throws {
    service.answer(.needsTerms)
    _ = try await started()
    service.fail()
    #expect(try await started().screen == .finishFirst(.terms))
    service.answer(.open)
    _ = try await started()
    service.fail()
    #expect(try await started().screen == .home)
  }

  @Test(arguments: [
    (AccountGate.needsTerms, RootModel.Screen.finishFirst(.terms)), (.open, .home)
  ])
  func `a start shows what the server last said while it is asked`(
    gate: AccountGate, screen: RootModel.Screen
  ) async throws {
    service.answer(gate)
    _ = try await started()
    service.answer(.leaving)
    let release = hold()
    let root = root()
    let start = Task { await root.askAgain() }
    await settle()
    #expect(root.screen == screen)
    release.finish()
    await start.value
    #expect(root.screen == .finishFirst(.leaving))
  }

  @Test func `signing out does not wait for an answer about the gate`() async throws {
    service.answer(.needsTerms)
    _ = try await started()
    let release = hold()
    let root = root()
    let loop = Task { await root.run() }
    await settle()
    #expect(root.screen == .finishFirst(.terms))
    try await sessions.signOut()
    await settle()
    #expect(root.screen == .logIn)
    release.finish()
    await settle()
    #expect(root.screen == .logIn)
    loop.cancel()
    await loop.value
  }

  @Test func `an older answer does not undo a newer one`() async throws {
    let root = try await started()
    service.answer(.needsTerms)
    let release = hold()
    let older = Task { await root.askAgain() }
    await settle()
    service.during(nil)
    service.answer(.open)
    await root.askAgain()
    release.finish()
    await older.value
    #expect(root.screen == .home)
  }

  @Test func `nothing changes under an open page of the website`() async throws {
    service.answer(.needsHandle)
    let root = try await started()
    let model = FinishFirstModel(.username, root: root)
    service.answer(.open, needsOnboarding: true)
    let release = hold()
    let earlier = Task { await root.askAgain() }
    await settle()
    model.open()
    release.finish()
    await earlier.value
    await root.askAgain()
    #expect(root.screen == .finishFirst(.username))
    await model.pageClosed()
    #expect(root.screen == .finishFirst(.setUp))
  }

  @Test func `a page left open by the runner before holds up nothing`() async throws {
    service.answer(.needsHandle)
    let root = try await started()
    FinishFirstModel(.username, root: root).open()
    try await sessions.signOut()
    let loop = Task { await root.run() }
    await settle()
    try await signIn("two")
    await settle()
    service.answer(.open)
    await root.askAgain()
    loop.cancel()
    await loop.value
    #expect(root.screen == .home)
  }

  @Test func `with no signal later, the runner stays where they are`() async throws {
    let root = try await started()
    service.answer(.needsTerms)
    _ = try await started()
    service.fail()
    await root.askAgain()
    #expect(root.screen == .home)
  }

  @Test func `signing in forgets the runner before, then asks the gate`() async throws {
    service.answer(.needsHandle)
    let root = root()
    await root.askAgain()
    try await signIn()
    await run(root, until: .finishFirst(.username))
    #expect(forgotten.count == 2)
  }

  @Test func `signing out goes to sign-in, and forgets what was unfinished`() async throws {
    service.answer(.leaving)
    let root = try await started()
    let model = FinishFirstModel(.leaving, root: root)
    await model.signOut()
    await run(root, until: .logIn)
    // Once for finding nobody signed in, once for hearing they left.
    #expect(forgotten.count == 2)
    service.fail()
    #expect(try await started().screen == .home)
  }

  @Test func `a session the server ended while it was asked shows nothing yet`() async throws {
    let sessions = sessions
    service.during { try? await sessions.refused(#require(SessionToken("one"))) }
    service.fail()
    let root = try await started()
    #expect(root.screen == .starting)
    await run(root, until: .logIn)
  }

  @Test(arguments: [true, false])
  func `an answer about the runner before shows nothing`(fails: Bool) async throws {
    let root = try await started()
    let (held, release) = AsyncStream<Void>.makeStream()
    service.answer(.leaving)
    if fails {
      service.fail()
    }
    service.during { for await _ in held {} }
    let late = Task { await root.askAgain() }
    await Task.yield()
    service.during(nil)
    try await sessions.signOut()
    await run(root, until: .logIn)
    try await signIn("two")
    release.finish()
    await late.value
    #expect(root.screen == .logIn)
  }

  @Test func `a page of the website is asked about when it closes`() async throws {
    service.answer(.needsTerms)
    let root = try await started()
    let model = FinishFirstModel(.terms, root: root)
    #expect(model.screen == .finishFirst)
    #expect(model.page == nil)
    model.open()
    #expect(model.page == .terms)
    service.answer(.open)
    await model.pageClosed()
    #expect(root.screen == .home)
  }

  @Test func `each unfinished thing has its own words and page`() {
    for part in [\Unfinished.title, \.why, \.action] {
      #expect(Set(Unfinished.allCases.map { $0[keyPath: part].text }).count == Unfinished.allCases.count)
    }
    #expect(Unfinished.allCases.map(\.page) == [.username, .terms, .setUp, .leaving])
    #expect(Unfinished.terms.title.text == "Our terms changed")
    #expect(Unfinished.terms.action.text == "Read the terms")
    #expect(Unfinished.leaving.why.text.contains("set to be deleted"))
  }
}

private final class Counter: Sendable {
  private let value = Mutex(0)

  var count: Int {
    value.withLock(\.self)
  }

  func add() {
    value.withLock { $0 += 1 }
  }
}
