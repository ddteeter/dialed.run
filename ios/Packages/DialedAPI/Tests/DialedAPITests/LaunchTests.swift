@testable import DialedAPI
import DialedDomain
import DialedPlatform
import DialedTestSupport
import Foundation
import HTTPTypes
import Testing

struct LaunchTests {
  private let server = StubServer()

  private func client(answering body: String) async throws -> DialedClient {
    server.answer = .init(body: body)
    let sessions = SessionStore(keychain: MemoryKeychain())
    try await sessions.signIn(#require(SessionToken("bearer")))
    return try DialedClient(
      server: #require(URL(string: "https://api.test")), sessions: sessions, transport: server
    )
  }

  @Test(arguments: [
    ("leaving", AccountGate.leaving), ("needs-terms", .needsTerms), ("renamed", .renamed),
    ("needs-handle", .needsHandle), ("has-handle", .open)
  ])
  func `each gate is the one the server named`(sent: String, gate: AccountGate) async throws {
    let client = try await client(answering: #"{"gate": "\#(sent)"}"#)
    #expect(try await client.accountGate() == gate)
    #expect(server.requests.map(\.path) == ["/v1/account/gate"])
  }

  @Test func `a gate this build does not know counts as open`() async throws {
    let client = try await client(answering: #"{"gate": "needs-shoes"}"#)
    #expect(try await client.accountGate() == .open)
  }

  @Test(arguments: [
    (#", "minimumAppVersion": "1.4.0""#, "1.4.0"), ("", nil)
  ] as [(String, String?)])
  func `the oldest version answered is the one the server names`(
    sent: String, oldest: String?
  ) async throws {
    let client = try await client(answering: #"{"apiVersion": 1\#(sent)}"#)
    #expect(try await client.oldestVersion() == oldest)
    #expect(server.requests.map(\.path) == ["/v1/meta"])
  }

  @Test(arguments: [true, false])
  func `onboarding is owed when the server says so`(owed: Bool) async throws {
    let client = try await client(answering: #"{"required": \#(owed)}"#)
    #expect(try await client.needsOnboarding() == owed)
    #expect(server.requests.map(\.path) == ["/v1/account/onboarding"])
  }

  @Test(arguments: [
    ("f", "km", Units(temperature: .fahrenheit, distance: .kilometres)),
    ("c", "mi", Units(temperature: .celsius, distance: .miles))
  ])
  func `the units are the runner's`(temp: String, distance: String, units: Units) async throws {
    let client = try await client(answering: Self.preferences(temp, distance))
    #expect(try await client.units() == units)
    #expect(server.requests.map(\.path) == ["/v1/account/preferences"])
  }

  @Test(arguments: [("k", "km"), ("c", "furlong")])
  func `a unit this build does not know is a failure`(temp: String, distance: String) async throws {
    let client = try await client(answering: Self.preferences(temp, distance))
    await #expect(throws: APIFailure.unreadable(status: 200)) { try await client.units() }
  }

  private static func preferences(_ temp: String, _ distance: String) -> String {
    #"{"units": {"temperature": "\#(temp)", "distance": "\#(distance)"}}"#
  }
}
