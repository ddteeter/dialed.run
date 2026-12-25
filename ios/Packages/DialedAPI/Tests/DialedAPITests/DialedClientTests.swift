@testable import DialedAPI
import DialedPlatform
import DialedTestSupport
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Synchronization
import Testing

struct DialedClientTests {
  private let server = StubServer()
  private let keychain = MemoryKeychain()
  private let sessions: SessionStore
  private let client: DialedClient

  init() throws {
    sessions = SessionStore(keychain: keychain)
    client = try DialedClient(
      server: #require(URL(string: "https://api.test")), sessions: sessions, transport: server
    )
  }

  private static let user = #"{"id": "u1", "email": "a@b.co", "emailConfirmed": true}"#
  private static let account = """
  {"user": {"id": "u1", "email": "a@b.co", "emailConfirmed": false, "hasPassword": true}}
  """

  private static func problem(_ code: String, _ status: Int) -> StubServer.Answer {
    .init(
      status: status, type: "application/problem+json",
      body: #"{"code": "\#(code)", "status": \#(status), "title": "No."}"#
    )
  }

  private func startSession(_ bearer: String = "old") async throws {
    try await sessions.signIn(#require(SessionToken(bearer)))
  }

  @Test func `signing in keeps the token, and sends none`() async throws {
    server.answer = .init(body: "{\"user\": \(Self.user)}", headers: ["set-auth-token": "new"])
    let account = try await client.signIn(email: "a@b.co", password: "secret")
    #expect(account == Account(id: "u1", email: "a@b.co", isEmailConfirmed: true))
    #expect(try await sessions.token()?.bearer == "new")
    #expect(server.requests.map(\.path) == ["/v1/auth/sign-in/email"])
    #expect(server.requests.first?.headerFields[.authorization] == nil)
  }

  @Test func `a sign-in with a blank token is not one`() async throws {
    server.answer = .init(body: "{\"user\": \(Self.user)}", headers: ["set-auth-token": ""])
    await #expect(throws: APIFailure.unreadable(status: 200)) {
      try await client.signIn(email: "a@b.co", password: "secret")
    }
    #expect(try await sessions.token() == nil)
  }

  @Test func `a wrong password ends no session`() async throws {
    try await startSession()
    server.answer = Self.problem("CREDENTIALS_REFUSED", 401)
    let failure = await #expect(throws: APIFailure.self) {
      try await client.signIn(email: "a@b.co", password: "secret")
    }
    guard case let .refused(problem) = failure else {
      Issue.record("not refused: \(String(describing: failure))")
      return
    }
    #expect(problem.code == .credentialsRefused)
    #expect(try await sessions.token()?.bearer == "old")
  }

  @Test func `a call sends the session`() async throws {
    try await startSession()
    server.answer = .init(body: Self.account)
    #expect(try await client.account() == Account(id: "u1", email: "a@b.co", isEmailConfirmed: false))
    #expect(server.requests.first?.headerFields[.authorization] == "Bearer old")
  }

  @Test func `a call with nobody signed in sends no header`() async throws {
    server.answer = Self.problem("AUTH_REQUIRED", 401)
    await #expect(throws: APIFailure.self) { try await client.account() }
    #expect(server.requests.first?.headerFields[.authorization] == nil)
  }

  @Test func `a token the server swaps replaces the one held`() async throws {
    try await startSession()
    server.answer = .init(body: Self.account, headers: ["set-auth-token": "new"])
    _ = try await client.account()
    #expect(try await sessions.token()?.bearer == "new")
  }

  @Test func `an ended session is forgotten, and any other refusal keeps it`() async throws {
    try await startSession()
    server.answer = Self.problem("ACCOUNT_UNAVAILABLE", 403)
    await #expect(throws: APIFailure.self) { try await client.account() }
    #expect(try await sessions.token()?.bearer == "old")
    server.answer = Self.problem("AUTH_REQUIRED", 401)
    await #expect(throws: APIFailure.self) { try await client.account() }
    #expect(try await sessions.token() == nil)
    var changes = sessions.changes.makeAsyncIterator()
    #expect(await changes.next() == .expired)
  }

  @Test func `signing out forgets the session, whatever the server says`() async throws {
    for answer in [nil, Self.problem("AUTH_REQUIRED", 401), .init(body: #"{"signedOut": true}"#)] {
      try await startSession()
      server.answer = answer
      try await client.signOut()
      #expect(try await sessions.token() == nil)
      var changes = sessions.changes.makeAsyncIterator()
      #expect(await changes.next() == .signedOut)
    }
    #expect(server.requests.allSatisfy { $0.headerFields[.authorization] == "Bearer old" })
  }

  @Test func `signing out does not wait for the server`() async throws {
    try await startSession()
    server.answer = .init(body: #"{"signedOut": true}"#, headers: ["set-auth-token": "swapped"])
    let sessions = sessions
    let held = Mutex<[SessionToken?]>([])
    server.during {
      let token = try? await sessions.token()
      held.withLock { $0.append(token) }
      // Someone else signs in before the answer comes.
      try? await sessions.signIn(#require(SessionToken("next")))
    }
    try await client.signOut()
    #expect(held.withLock(\.self) == [nil])
    #expect(server.requests.map { $0.headerFields[.authorization] } == ["Bearer old"])
    #expect(try await sessions.token()?.bearer == "next")
  }

  @Test func `signing out with nobody signed in asks the server nothing`() async throws {
    try await client.signOut()
    #expect(server.requests.isEmpty)
    var changes = sessions.changes.makeAsyncIterator()
    #expect(await changes.next() == .signedOut)
  }

  @Test func `a locked phone is not signed out, and nothing is sent`() async throws {
    keychain.fail(with: KeychainError(status: -25308))
    await #expect(throws: APIFailure.locked) { try await client.account() }
    await #expect(throws: APIFailure.locked) { try await client.signOut() }
    #expect(server.requests.isEmpty)
    server.answer = .init(body: "{\"user\": \(Self.user)}", headers: ["set-auth-token": "new"])
    await #expect(throws: APIFailure.locked) {
      try await client.signIn(email: "a@b.co", password: "secret")
    }
  }

  @Test func `no answer is unreachable, and a cancelled call is only that`() async throws {
    server.answer = nil
    await #expect(throws: APIFailure.unreachable) { try await client.account() }
    for cancelled in [URLError(.cancelled) as any Error, CancellationError()] {
      server.failure = cancelled
      await #expect(throws: CancellationError.self) { try await client.account() }
    }
  }

  @Test func `an answer that is not the contract's cannot be read`() async throws {
    server.answer = .init(body: "{}")
    await #expect(throws: APIFailure.unreadable(status: 200)) { try await client.account() }
    server.answer = .init(status: 204, body: "")
    await #expect(throws: APIFailure.unreadable(status: 200)) { try await client.account() }
    server.answer = .init(status: 502, type: "text/html", body: "<h1>Bad gateway</h1>")
    await #expect(throws: APIFailure.unreadable(status: 502)) { try await client.account() }
    server.answer = .init(status: 500, body: nil)
    await #expect(throws: APIFailure.unreadable(status: 500)) { try await client.account() }
    server.answer = .init(status: 500, body: "{", breaksOff: URLError(.networkConnectionLost))
    await #expect(throws: APIFailure.unreadable(status: 500)) { try await client.account() }
    server.answer = Self.problem("INTERNAL", 500)
    server.answer?.body?.append(String(repeating: " ", count: 64 * 1024))
    await #expect(throws: APIFailure.unreadable(status: 500)) { try await client.account() }
  }

  @Test func `a limit says how long to wait`() async throws {
    var limited = Self.problem("RATE_LIMITED", 429)
    limited.headers = ["retry-after": "60"]
    server.answer = limited
    let failure = await #expect(throws: APIFailure.self) {
      try await client.signIn(email: "a@b.co", password: "secret")
    }
    guard case let .refused(problem) = failure else {
      Issue.record("not refused: \(String(describing: failure))")
      return
    }
    #expect(problem.retryAfter == .seconds(60))
  }

  @Test func `a photo is its bytes, asked for by size and version`() async throws {
    try await startSession()
    server.answer = .init(type: "image/webp", body: "bytes")
    for size in PhotoSize.allCases {
      let photo = try await client.closetPhoto(of: "P1", size, version: "v2")
      #expect(photo == Data("bytes".utf8))
    }
    #expect(server.requests.map(\.path) == ["thumb", "card", "full"].map {
      "/v1/closet/pieces/P1/photos/\($0)?v=v2"
    })
  }

  @Test func `a photo the runner cannot see is told from no signal`() async throws {
    try await startSession()
    server.answer = Self.problem("NOT_FOUND", 404)
    let failure = await #expect(throws: APIFailure.self) { try await photo() }
    guard case let .refused(problem) = failure else {
      Issue.record("not refused: \(String(describing: failure))")
      return
    }
    #expect(problem.code == .notFound)
    server.answer = nil
    await #expect(throws: APIFailure.unreachable) { try await photo() }
  }

  @Test func `a photo cut off halfway is no answer`() async throws {
    try await startSession()
    server.answer = .init(type: "image/webp", body: "by", breaksOff: URLError(.networkConnectionLost))
    await #expect(throws: APIFailure.unreachable) { try await photo() }
    server.answer = .init(type: "image/webp", body: "by", breaksOff: URLError(.cancelled))
    await #expect(throws: CancellationError.self) { try await photo() }
  }

  private func photo() async throws -> Data {
    try await client.closetPhoto(of: "P1", .thumb, version: nil)
  }

  @Test func `no failure carries the password or the token`() async throws {
    try await startSession("old-token")
    for answer in [nil, .init(body: "{}"), Self.problem("INTERNAL", 500)] {
      server.answer = answer
      for call in [
        { _ = try await client.signIn(email: "a@b.co", password: "secret") },
        { _ = try await client.account() }
      ] {
        do {
          try await call()
          Issue.record("it did not fail")
        } catch {
          var printed = ""
          dump(error, to: &printed)
          #expect(!printed.contains("secret") && !printed.contains("old-token"))
        }
      }
    }
  }

  @Test func `the server and the operations with no session are the contract's`() throws {
    let contract = URL(filePath: #filePath).deletingLastPathComponent()
      .appending(path: "../../../../../openapi/v1.json").standardized
    let file = try JSONDecoder().decode(Contract.self, from: Data(contentsOf: contract))
    let open = file.paths.values.flatMap(\.values).filter { ($0.security ?? []).isEmpty }
    #expect(Set(open.map(\.operationId)) == SessionMiddleware.withoutSession)
    #expect(file.servers.map(\.url) == [DialedClient.contractServer])
  }

  @Test func `the app's own transport can be made`() throws {
    _ = try DialedClient(server: #require(URL(string: "https://api.test")), sessions: sessions)
  }
}

private struct Contract: Decodable {
  struct Server: Decodable {
    let url: URL?
  }

  let servers: [Server]
  let paths: [String: [String: Operation]]
}

private struct Operation: Decodable {
  let operationId: String
  let security: [[String: [String]]]?
}
