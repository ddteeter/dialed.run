@testable import DialedAPI
import DialedDomain
import DialedPlatform
import DialedTestSupport
import Foundation
import Testing

struct ServerClosetTests {
  /// What the server answered for a seeded account, as it was sent.
  private static let answer = #"""
  {"data":[{"id":"01MAGBP0EWZ9HB3VAMERMNBGK6","name":"Journey shell","brand":null,"category":"top",
  "type":null,"retired":false,"retiredAt":null,"addedAt":"2026-12-23T02:29:00.000Z","group":"tops",
  "generic":true,"layer":null,"size":null,"color":null,"colorName":null,"colorHex":null,
  "visibility":null,"gender":null,"stated":{},"effective":{},"reading":false}],"totalCount":1}
  """#

  @Test func `a closet is read as the server sends it`() async throws {
    let server = StubServer()
    server.answer = .init(body: Self.answer)
    let client = try DialedClient(
      server: #require(URL(string: "https://api.test")),
      sessions: SessionStore(keychain: MemoryKeychain()), transport: server
    )
    #expect(try await client.closet().map(\.name) == ["Journey shell"])
  }
}
