@testable import DialedAPI
import Foundation
import Testing

struct ServerDatesTests {
  private let dates = ServerDates()

  @Test(arguments: [
    ("2026-12-23T04:57:28.250Z", 1_798_001_848.25), ("2026-12-23T04:57:28Z", 1_798_001_848)
  ])
  func `a time is read with milliseconds and without`(sent: String, seconds: Double) throws {
    #expect(try abs(dates.decode(sent).timeIntervalSince1970 - seconds) < 0.0005)
  }

  @Test(arguments: ["", "yesterday", "2026-12-23"])
  func `anything else is not a time`(sent: String) {
    #expect(throws: (any Error).self) { try dates.decode(sent) }
  }

  @Test func `a time is sent as the server writes it`() {
    #expect(dates.encode(Date(timeIntervalSince1970: 1_798_001_848.25)) == "2026-12-23T04:57:28.250Z")
  }
}
