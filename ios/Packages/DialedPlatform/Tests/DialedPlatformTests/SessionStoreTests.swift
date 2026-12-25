@testable import DialedPlatform
import Foundation
import Synchronization
import Testing

/// The session's life over a Keychain (PLAT-13).
struct SessionStoreTests {
  private let keychain = StubKeychain()
  private let first: SessionToken
  private let second: SessionToken

  init() throws {
    first = try #require(SessionToken("first"))
    second = try #require(SessionToken("second"))
  }

  private func stored() -> String? {
    keychain.value.withLock { $0 }.flatMap { String(bytes: $0, encoding: .utf8) }
  }

  @Test func `what sign-in answered is there after a relaunch`() async throws {
    try await SessionStore(keychain: keychain).signIn(first)
    #expect(try await SessionStore(keychain: keychain).token() == first)
  }

  @Test func `nobody is signed in on a new phone, or with an entry that holds no token`() async throws {
    #expect(try await SessionStore(keychain: keychain).token() == nil)
    for unreadable in [Data(), Data([0xFF])] {
      keychain.write(unreadable, to: .session)
      #expect(try await SessionStore(keychain: keychain).token() == nil)
    }
  }

  @Test func `a token the server rotated replaces the Keychain's`() async throws {
    let store = SessionStore(keychain: keychain)
    try await store.signIn(first)
    try await store.replace(first, with: second)
    #expect(try await store.token() == second)
    #expect(stored() == "second")
  }

  @Test func `a late rotation brings back nobody's session`() async throws {
    let store = SessionStore(keychain: keychain)
    try await store.signIn(first)
    try await store.signOut()
    try await store.replace(first, with: second)
    #expect(try await store.token() == nil)
    #expect(stored() == nil)
  }

  @Test func `the same token again is not written again`() async throws {
    let store = SessionStore(keychain: keychain)
    try await store.signIn(first)
    try await store.replace(first, with: first)
    #expect(keychain.writes.withLock { $0 } == 1)
  }

  @Test func `a session the server ended is forgotten, and says so`() async throws {
    let store = SessionStore(keychain: keychain)
    try await store.signIn(first)
    try await store.refused(first)
    #expect(try await store.token() == nil)
    #expect(stored() == nil)
    #expect(await next(of: store) == .expired)
  }

  @Test func `a late refusal of an older token ends nothing`() async throws {
    let store = SessionStore(keychain: keychain)
    try await store.signIn(second)
    try await store.refused(first)
    #expect(try await store.token() == second)
    #expect(await next(of: store) == .signedIn)
  }

  @Test func `signing out forgets, and says so`() async throws {
    let store = SessionStore(keychain: keychain)
    try await store.signIn(first)
    try await store.signOut()
    #expect(stored() == nil)
    #expect(await next(of: store) == .signedOut)
  }

  @Test func `a locked phone is not a signed-out one`() async throws {
    keychain.write(Data("first".utf8), to: .session)
    keychain.isLocked.withLock { $0 = true }
    let store = SessionStore(keychain: keychain)
    await #expect(throws: KeychainError(status: -25308)) { try await store.token() }
    keychain.isLocked.withLock { $0 = false }
    #expect(try await store.token() == first)
  }

  @Test func `no print of a token shows it`() {
    var dumped = ""
    dump(first, to: &dumped)
    #expect(!"\(first) \(String(reflecting: first)) \(dumped)".contains("first"))
    #expect(SessionToken("") == nil)
  }

  private func next(of store: SessionStore) async -> SessionState? {
    var changes = store.changes.makeAsyncIterator()
    return await changes.next()
  }
}

/// This package's tests cannot link DialedTestSupport, which depends on it.
private final class StubKeychain: KeychainStore {
  let value = Mutex<Data?>(nil)
  let writes = Mutex(0)
  let isLocked = Mutex(false)

  func read(_: KeychainItem) throws -> Data? {
    if isLocked.withLock({ $0 }) {
      throw KeychainError(status: -25308)
    }
    return value.withLock { $0 }
  }

  func write(_ new: Data, to _: KeychainItem) {
    value.withLock { $0 = new }
    writes.withLock { $0 += 1 }
  }

  func remove(_: KeychainItem) {
    value.withLock { $0 = nil }
  }
}
