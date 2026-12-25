import DialedDomain
import DialedPlatform
import Foundation
import Gates
import Testing

/// A question the server has not answered holds up nothing else.
@MainActor
final class NoAnswerTests: GatePhone {
  private let (held, release) = AsyncStream<Void>.makeStream()

  @Test func `signing in is acted on while the version has no answer`() async throws {
    service.beforeOldest { [held] in for await _ in held {} }
    let root = root()
    let loop = Task { await root.run() }
    #expect(await reaches(.logIn, root))
    try await signIn()
    #expect(await reaches(.home, root))
    await end(loop)
  }

  @Test func `signing out is acted on while the server has not said who it is`() async throws {
    service.beforeRunner { [held] in for await _ in held {} }
    try await SessionStore(keychain: keychain).signIn(#require(SessionToken("one")))
    let root = root()
    let loop = Task { await root.run() }
    #expect(await reaches(.home, root))
    try await root.signOut()
    #expect(await reaches(.logIn, root))
    await end(loop)
  }

  @Test func `a start shows the app before the version is known, and stops it after`() async throws {
    service.oldest(.success("2.0.0"))
    service.beforeOldest { [held] in for await _ in held {} }
    try await SessionStore(keychain: keychain).signIn(#require(SessionToken("one")))
    let root = root()
    let loop = Task { await root.run() }
    #expect(await reaches(.home, root))
    release.finish()
    #expect(await reaches(.update, root))
    await end(loop)
  }

  @Test(arguments: [true, false])
  func `a version known to be too old is stopped before it is asked again`(isSignedIn: Bool) async throws {
    service.oldest(.success("2.0.0"))
    await self.root().askAgain()
    service.beforeOldest { [held] in for await _ in held {} }
    if isSignedIn {
      try await SessionStore(keychain: keychain).signIn(#require(SessionToken("one")))
    }
    let root = root()
    let loop = Task { await root.run() }
    #expect(await reaches(.update, root))
    await end(loop)
  }

  @Test func `a version turning out too old waits for the open page to close`() async throws {
    service.answer(.needsTerms)
    let root = try await started()
    let model = FinishFirstModel(.terms, root: root)
    service.oldest(.success("2.0.0"))
    service.beforeOldest { [held] in for await _ in held {} }
    let asked = Task { await root.askAgain() }
    await settle()
    model.open()
    release.finish()
    await asked.value
    #expect(root.screen == .finishFirst(.terms))
    await model.pageClosed()
    #expect(root.screen == .update)
  }

  /// What the phone keeps cannot be changed there, so it still says too old.
  @Test func `the server's answer outranks what a full phone still keeps`() async throws {
    service.oldest(.success("2.0.0"))
    let root = root()
    await root.askAgain()
    let folder = memory.deletingLastPathComponent().path
    try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder)
    defer { try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder) }
    service.oldest(.success(nil))
    await root.askAgain()
    #expect(root.screen == .logIn)
  }

  private func end(_ loop: Task<Void, Never>) async {
    release.finish()
    loop.cancel()
    await loop.value
  }
}
