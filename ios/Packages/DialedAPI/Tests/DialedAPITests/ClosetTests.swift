@testable import DialedAPI
import DialedDomain
import DialedPlatform
import DialedTestSupport
import Foundation
import HTTPTypes
import Testing

struct ClosetTests {
  private let server = StubServer()

  /// The closet the server answers with, of one piece: `more` is laid over a
  /// starter with nothing known about it.
  private func closet(_ more: [String: Any] = [:]) async throws -> [ClosetPiece] {
    let facts: [String: Any] = [
      "weight": "mid", "fabric": "synthetic", "windResistant": false, "waterResistant": false
    ]
    var piece: [String: Any] = [
      "id": "P1", "name": "Tee", "category": "top", "group": "tops", "generic": true,
      "retired": false, "reading": false, "addedAt": "2026-12-01T12:00:00.000Z",
      "stated": facts, "effective": facts
    ]
    for key in ["brand", "type", "retiredAt", "layer", "size", "color", "colorName", "colorHex"] {
      piece[key] = NSNull()
    }
    piece["visibility"] = NSNull()
    piece["gender"] = NSNull()
    piece.merge(more) { _, new in new }
    let page = try JSONSerialization.data(withJSONObject: ["data": [piece], "totalCount": 1])
    server.answer = .init(body: String(bytes: page, encoding: .utf8))
    let sessions = SessionStore(keychain: MemoryKeychain())
    try await sessions.signIn(#require(SessionToken("bearer")))
    let client = try DialedClient(
      server: #require(URL(string: "https://api.test")), sessions: sessions, transport: server
    )
    return try await client.closet()
  }

  @Test func `a starter has only what the server knows`() async throws {
    let expected = ClosetPiece(
      id: "P1", name: "Tee", brand: nil, category: "top", type: nil, group: "tops",
      isRetired: false, isGeneric: true, isReading: false, worksAt: nil, record: nil, photo: nil
    )
    #expect(try await closet() == [expected])
    #expect(server.requests.map(\.path) == ["/v1/closet/pieces?includeRetired=true"])
  }

  @Test func `a worn piece has everything`() async throws {
    let pieces = try await closet([
      "name": "Rover", "brand": "Janji", "category": "cape", "type": "half_zip", "group": "capes",
      "generic": false, "retired": true, "reading": true, "range": ["lowC": 3.5, "highC": 8],
      "record": [
        "runCount": 9, "verdictCount": 7, "dialedCount": 5, "warmCount": 1, "coldCount": 1,
        "mileageM": 81000.5, "buckets": [], "pairsWith": []
      ],
      "photo": photo("/v1/closet/pieces/P1/photos/card?v=v2", checking: true)
    ])
    let expected = ClosetPiece(
      id: "P1", name: "Rover", brand: "Janji", category: "cape", type: "half_zip", group: "capes",
      isRetired: true, isGeneric: false, isReading: true, worksAt: WorksAt(lowC: 3.5, highC: 8),
      record: .init(runs: 9, judged: 7, dialed: 5, metres: 81000.5),
      photo: .init(version: "v2", isChecking: true)
    )
    #expect(pieces == [expected])
  }

  @Test(arguments: [("/p?w=1&v=a%2Fb", "a/b"), ("/p?w=1", nil), ("/p", nil)])
  func `a photo's version is its address's`(address: String, version: String?) async throws {
    let piece = try await closet(["photo": photo(address, checking: false)]).first
    #expect(piece?.photo == .init(version: version, isChecking: false))
  }

  private func photo(_ card: String, checking: Bool) -> [String: Any] {
    ["thumb": "/t", "card": card, "full": "/f", "checking": checking]
  }
}
