import DialedDesignCore
import DialedDomain
import DialedPlatform
import DialedTestSupport
import Gates
import Testing

/// The table of #1970: a test for each row and each rule under it.
@MainActor
final class RunOwnershipTests: GatePhone {
  @Test func `signing out forgets the runs while still signed in`() async throws {
    let root = try await started()
    try await root.signOut()
    #expect(await runs.calls == ["signed in as ana", "forget all"])
    #expect(try await sessions.token() == nil)
  }

  @Test func `runs that cannot be forgotten keep the runner signed in, to press again`() async throws {
    let root = try await started()
    await runs.fail(with: CancellationError())
    await #expect(throws: CancellationError.self) { try await root.signOut() }
    #expect(try await sessions.token() != nil)
    #expect(root.screen == .home)
    await runs.fail(with: nil)
    try await root.signOut()
    #expect(await runs.calls == [
      "signed in as ana", "forget all", "signed in as ana", "forget all"
    ])
    #expect(try await sessions.token() == nil)
  }

  @Test func `a sign-out the phone refuses shows what is left of the runs, with no signal`() async throws {
    let root = try await started()
    service.runner(.failure(CancellationError()))
    keychain.fail(with: KeychainError(status: -25308))
    await #expect(throws: (any Error).self) { try await root.signOut() }
    #expect(await runs.calls.last?.hasPrefix("signed in as ana") == true)
    #expect(await runs.calls.count == 3)
  }

  @Test func `runs that could not be shown again are told once the server says who it is`() async throws {
    let root = try await started()
    await runs.fail(with: CancellationError())
    try? await root.signOut()
    await runs.fail(with: nil)
    service.runner(.success("ana again"))
    await root.askAgain()
    #expect(await runs.calls.last == "signed in as ana again")
  }

  @Test func `a sign-out before the server said who it is shows no runs again`() async throws {
    service.runner(.failure(CancellationError()))
    let root = try await started()
    await runs.fail(with: CancellationError())
    try? await root.signOut()
    #expect(await runs.calls == ["forget all"])
  }

  @Test func `a sign-out that fails is told on its screen, and can be pressed again`() async throws {
    service.answer(.leaving)
    let root = try await started()
    let model = FinishFirstModel(.leaving, root: root)
    keychain.fail(with: KeychainError(status: -25308))
    await model.signOut()
    #expect(!model.signingOut.isSending)
    #expect(root.screen == .finishFirst(.leaving))
    keychain.fail(with: nil)
    await model.signOut()
    await run(root, until: .logIn)
  }

  @Test func `a second press while it signs out does nothing`() async throws {
    service.answer(.leaving)
    let model = try await FinishFirstModel(.leaving, root: started())
    async let first: Void = model.signOut()
    async let second: Void = model.signOut()
    _ = await (first, second)
    #expect(await runs.calls.count { $0.hasPrefix("forget") } == 1)
  }

  @Test func `a session that ends hides the runs before sign-in shows`() async throws {
    let root = try await started()
    try await sessions.refused(#require(SessionToken("one")))
    await run(root, until: .logIn)
    #expect(await runs.calls.suffix(1) == ["hide, signed out"])
    #expect(await !runs.calls.contains { $0.hasPrefix("forget") })
  }

  @Test(arguments: ["ana", "bo"])
  func `after an expiry the runs hear who signs in next`(next: String) async throws {
    let root = try await started()
    try await sessions.refused(#require(SessionToken("one")))
    await run(root, until: .logIn)
    service.runner(.success(next))
    try await signIn("two")
    await run(root, until: .home)
    await root.askAgain()
    #expect(await runs.calls.last == "signed in as \(next)")
    #expect(await !runs.calls.contains { $0.hasPrefix("forget") })
  }

  @Test func `a start with nobody signed in hides the runs`() async {
    await root().askAgain()
    #expect(await runs.calls == ["hide, signed out"])
  }

  @Test func `a start with a session says nothing until the server names the runner`() async throws {
    service.runner(.failure(CancellationError()))
    let root = try await started()
    #expect(await runs.calls.isEmpty)
    service.runner(.success("ana"))
    await root.askAgain()
    await root.askAgain()
    #expect(await runs.calls == ["signed in as ana"])
  }

  @Test func `runs that cannot be hidden yet keep sign-in away, and are asked again`() async {
    await runs.fail(with: CancellationError())
    let root = root()
    await root.askAgain()
    #expect(root.screen == .starting)
    await runs.fail(with: nil)
    await root.askAgain()
    #expect(root.screen == .logIn)
    #expect(await runs.calls == ["hide, signed out", "hide, signed out"])
  }

  @Test func `runs that could not be told are told the next time`() async throws {
    await runs.fail(with: CancellationError())
    let root = try await started()
    #expect(root.screen == .home)
    await runs.fail(with: nil)
    await root.askAgain()
    #expect(await runs.calls == ["signed in as ana", "signed in as ana"])
  }

  @Test func `a late answer about the runner before tells the runs nothing`() async throws {
    let (held, release) = AsyncStream<Void>.makeStream()
    service.beforeRunner { for await _ in held {} }
    let earlier = SessionStore(keychain: keychain)
    try await earlier.signIn(#require(SessionToken("one")))
    let root = root()
    let late = Task { await root.askAgain() }
    while root.screen != .home {
      await Task.yield()
    }
    service.beforeRunner(nil)
    service.runner(.success("bo"))
    try await sessions.refused(#require(SessionToken("one")))
    await run(root, until: .logIn)
    try await signIn("two")
    await run(root, until: .home)
    release.finish()
    await late.value
    #expect(await !runs.calls.contains("signed in as ana"))
  }

  @Test func `runs hidden late do not take the next runner back to sign-in`() async throws {
    let (held, release) = AsyncStream<Void>.makeStream()
    await runs.beforeHiding { for await _ in held {} }
    let root = root()
    let late = Task { await root.askAgain() }
    while forgotten.count == 0 {
      await Task.yield()
    }
    await runs.beforeHiding(nil)
    await root.askAgain()
    #expect(root.screen == .logIn)
    try await signIn()
    await run(root, until: .home)
    release.finish()
    await late.value
    #expect(root.screen == .home)
  }
}
