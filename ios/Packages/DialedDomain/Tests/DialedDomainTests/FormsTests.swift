import DialedDomain
import Testing

struct FormsTests {
  @Test func `a pair keeps its two forms apart`() {
    let pace = Forms(shown: "8:20 /mi", said: "8 minutes 20 seconds per mile")
    #expect(pace.shown == "8:20 /mi")
    #expect(pace.said == "8 minutes 20 seconds per mile")
  }

  @Test func `plain words are said as they are drawn`() {
    #expect(Forms("Indoor") == Forms(shown: "Indoor", said: "Indoor"))
  }

  @Test func `a verdict leans the way its sign says`() {
    #expect(Verdict.allCases.map(\.side) == [.cold, .cold, .dialed, .warm, .warm])
    #expect(VerdictSide.allCases == [.cold, .dialed, .warm])
  }

  @Test func `several on one line have a dot between them, said as a comma`() {
    let line = Forms(joining: [Forms(shown: "8 mi", said: "8 miles"), Forms("Dialed")])
    #expect(line == Forms(shown: "8 mi · Dialed", said: "8 miles, Dialed"))
  }

  @Test func `a line is drawn in its parts, each with the dot that follows it`() {
    let line = Forms(joining: [Forms("Dialed 8 of 9"), Forms("30–41°"), Forms("9 runs")])
    #expect(line.drawnParts == [
      "Dialed 8 of 9\u{A0}·\u{A0}", "30–41°\u{A0}·\u{A0}", "9 runs"
    ])
    #expect(Forms("9 runs").drawnParts == ["9 runs"])
  }
}
