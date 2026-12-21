import DialedDomain
import Testing

struct EntryTests {
  @Test func `an audience is the web's`() throws {
    let rows = try Golden<AudienceFile>("audience").file.audiences
    #expect(rows.map(\.stored) == Audience.allCases)
    for row in rows {
      #expect(row.stored.writable == row.writable)
      #expect(row.stored.word == row.word)
      #expect(row.stored.isSeenByStrangers == row.seenByStrangers)
    }
    #expect(Set(rows.map(\.writable)) == Set(WritableAudience.allCases))
  }

  @Test func `a verdict is the web's, coldest first`() throws {
    let rows = try Golden<VerdictsFile>("verdicts").file.verdictScale
    #expect(rows.map(\.value) == Verdict.allCases.map(\.rawValue))
    for (row, verdict) in zip(rows, Verdict.allCases) {
      #expect(verdict.token == row.token)
      #expect(verdict.label == row.label)
      #expect(verdict.hue.fill == row.fill)
      #expect(verdict.hue.onFill == row.onFill)
      #expect(verdict.hue.text == row.text)
    }
  }
}
