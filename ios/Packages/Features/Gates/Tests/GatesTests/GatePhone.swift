import DialedDesignCore
import DialedDomain
import DialedPlatform
import DialedRunStore
import DialedTestSupport
import Foundation
@testable import Gates
import Synchronization
import Testing

/// Answers as told. Signing out ends the session, as the client does.
final class ToldGate: GateService {
  private struct State {
    var beforeOldest: (@Sendable () async -> Void)?
    var beforeRunner: (@Sendable () async -> Void)?
    var gate: Result<AccountGate, any Error> = .success(.open)
    var needsOnboarding = false
    var oldest: Result<String?, any Error> = .success(nil)
    var runner: Result<String, any Error> = .success("ana")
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

  func oldest(_ answer: Result<String?, any Error>) {
    state.withLock { $0.oldest = answer }
  }

  func runner(_ answer: Result<String, any Error>) {
    state.withLock { $0.runner = answer }
  }

  func beforeOldest(_ work: (@Sendable () async -> Void)?) {
    state.withLock { $0.beforeOldest = work }
  }

  func oldestVersion() async throws -> String? {
    await state.withLock(\.beforeOldest)?()
    return try state.withLock(\.oldest).get()
  }

  func beforeRunner(_ work: (@Sendable () async -> Void)?) {
    state.withLock { $0.beforeRunner = work }
  }

  func runner() async throws -> String {
    let (runner, before) = state.withLock { ($0.runner, $0.beforeRunner) }
    await before?()
    return try runner.get()
  }

  func signOut() async throws {
    try await sessions.signOut()
  }
}

/// Writes down what it is told, and whether someone was signed in then.
actor ToldRuns: RunOwnership {
  private(set) var calls: [String] = []
  private var failure: (any Error)?
  private var beforeHiding: (@Sendable () async -> Void)?
  private let sessions: SessionStore

  init(_ sessions: SessionStore) {
    self.sessions = sessions
  }

  func fail(with failure: (any Error)?) {
    self.failure = failure
  }

  func signedIn(as runner: String) async throws {
    try await write("signed in as \(runner)")
  }

  func beforeHiding(_ work: (@Sendable () async -> Void)?) {
    beforeHiding = work
  }

  func hide() async throws {
    await beforeHiding?()
    try await write("hide")
  }

  func forgetAll() async throws {
    try await write("forget all")
  }

  private func write(_ call: String) async throws {
    let isSignedIn = await (try? sessions.token()) != nil
    calls.append(isSignedIn ? call : "\(call), signed out")
    if let failure {
      throw failure
    }
  }
}

/// A phone with nothing on it yet, and the root over it. Each set of tests is
/// one of these.
@MainActor
class GatePhone {
  let keychain = MemoryKeychain()
  let sessions: SessionStore
  let service: ToldGate
  let runs: ToldRuns
  let memory = FileManager.default.temporaryDirectory
    .appending(path: UUID().uuidString).appending(path: "gate")
  let forgotten = Removals()
  let version: AppVersion
  let ana = Account(id: "ana", email: "ana@example.com", isEmailConfirmed: true)
  let form = DraftHold()

  init() throws {
    version = try #require(AppVersion("1.2.0"))
    sessions = SessionStore(keychain: keychain)
    service = ToldGate(sessions)
    runs = ToldRuns(sessions)
  }

  deinit {
    try? FileManager.default.removeItem(at: memory.deletingLastPathComponent())
  }

  /// `later` is the session as a new start of the app reads it.
  func root(over later: SessionStore? = nil) -> RootModel {
    RootModel(
      sessions: later ?? sessions, service: service, memory: memory, runs: runs, version: version
    ) { [forgotten] in
      forgotten.add()
    }
  }

  func signIn(_ bearer: String = "one") async throws {
    try await sessions.signIn(#require(SessionToken(bearer)))
  }

  /// The app's loop over a form with something typed in it.
  func typing(in root: RootModel) async throws -> Task<Void, Never> {
    try await signedIn(as: ana)
    try own("ana")
    let loop = Task { await root.run() }
    #expect(await reaches(.home, root))
    // The runs are told whose they are beside the gate.
    await settle()
    root.drafts.hold(form, hasWork: true)
    return loop
  }

  func lapse(_ bearer: String = "one") async throws {
    try await sessions.refused(#require(SessionToken(bearer)))
  }

  func end(_ loop: Task<Void, Never>) async {
    loop.cancel()
    await loop.value
  }

  /// Signed in at an earlier start of the app.
  func signedIn(as account: Account, _ bearer: String = "one") async throws {
    try await SessionStore(keychain: keychain).signIn(#require(SessionToken(bearer)), as: account)
  }

  /// Writes down whose copies are on the phone, as that start did.
  func own(_ id: String) throws {
    let file = memory.appendingPathExtension("owner")
    try FileManager.default.createDirectory(
      at: file.deletingLastPathComponent(), withIntermediateDirectories: true
    )
    try Data(id.utf8).write(to: file)
  }

  /// A new start of the app, with someone signed in before it.
  func started() async throws -> RootModel {
    let earlier = SessionStore(keychain: keychain)
    try await earlier.signIn(#require(SessionToken("one")))
    let root = root()
    await root.askAgain()
    return root
  }

  /// Whether `screen` comes while something else is still waited for.
  func reaches(_ screen: RootModel.Screen, _ root: RootModel) async -> Bool {
    let end = ContinuousClock.now + .seconds(3)
    while root.screen != screen, ContinuousClock.now < end {
      await Task.yield()
    }
    return root.screen == screen
  }

  /// Holds the next answers of the gate, each as it was when it was asked,
  /// until the one returned is finished.
  func hold() -> AsyncStream<Void>.Continuation {
    let (held, release) = AsyncStream<Void>.makeStream()
    service.during { for await _ in held {} }
    return release
  }

  /// Lets what was started get as far as it can.
  func settle() async {
    for _ in 0 ..< 1000 {
      await Task.yield()
    }
  }

  /// Runs the app's loop until it shows `screen`.
  func run(_ root: RootModel, until screen: RootModel.Screen) async {
    let loop = Task { await root.run() }
    while root.screen != screen {
      await Task.yield()
    }
    loop.cancel()
    await loop.value
  }
}

/// Counts the times what the app can load again was removed.
final class Removals: Sendable {
  private let state = Mutex((count: 0, leavesSome: false))

  var count: Int {
    state.withLock(\.count)
  }

  func leaveSome(_ leavesSome: Bool) {
    state.withLock { $0.leavesSome = leavesSome }
  }

  /// Whether all of it went.
  func add() -> Bool {
    state.withLock { state in
      state.count += 1
      return !state.leavesSome
    }
  }
}

final class Counter: Sendable {
  private let value = Mutex(0)

  var count: Int {
    value.withLock(\.self)
  }

  func add() {
    value.withLock { $0 += 1 }
  }
}
