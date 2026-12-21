import DialedDomain
import Foundation
import Testing

struct HealthRunPayloadTests {
  /// The Health data rule's fields (D-256, `03-platform.md`). Changing this
  /// list is the owner's decision.
  private let ruled: Set = [
    "startedAt", "durationS", "distanceM", "indoor", "rpe", "lat", "lng", "externalId"
  ]

  @Test func `a run with everything known sends the rule's fields and no other`() throws {
    #expect(try Set(body(of: .run()).keys) == ruled)
  }

  @Test func `each field is what the server reads`() throws {
    let body = try body(of: .run())
    #expect(body["startedAt"] as? String == "2025-12-21T13:00:00Z")
    #expect(body["durationS"] as? Int == 3600)
    #expect(body["distanceM"] as? Double == 10000)
    #expect(body["indoor"] as? Bool == false)
    #expect(body["rpe"] as? Int == 6)
    #expect(body["lat"] as? Double == 41.88)
    #expect(body["lng"] as? Double == -87.63)
    #expect(body["externalId"] as? String == "00000000-0000-4000-8000-000000000007")
  }

  @Test func `what is not known is left out`() throws {
    let bare = WorkoutRecord.run(setting: .unknown, effort: nil, startPoint: nil)
    #expect(try Set(body(of: bare).keys) == ["startedAt", "durationS", "distanceM", "externalId"])
  }

  @Test func `a treadmill run says it was indoors`() throws {
    #expect(try body(of: .run(setting: .indoors))["indoor"] as? Bool == true)
  }

  @Test func `a point is written with its two decimals and no more`() throws {
    let candidate = try WorkoutCandidate(.run(), now: noonish, known: [])
    let payload = HealthRunPayload(candidate, distance: Distance(metres: 10000))
    let text = try #require(String(bytes: JSONEncoder().encode(payload), encoding: .utf8))
    #expect(text.contains("\"lat\":41.88") && text.contains("\"lng\":-87.63"))
  }

  @Test func `a distance the runner typed is the one sent`() throws {
    let typed = Distance(metres: 5000)
    #expect(try body(of: .run(distance: nil), distance: typed)["distanceM"] as? Double == 5000)
  }

  private func body(
    of record: WorkoutRecord, distance: Distance = Distance(metres: 10000)
  ) throws -> [String: Any] {
    let candidate = try WorkoutCandidate(record, now: noonish, known: [])
    let data = try JSONEncoder().encode(HealthRunPayload(candidate, distance: distance))
    return try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
  }
}
