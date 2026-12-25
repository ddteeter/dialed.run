import DialedDomain
import Testing

struct MeasuresTests {
  private let web: MeasuresFile

  init() throws {
    web = try Golden("measures").file
  }

  @Test func `a distance is the web's, tight and spaced`() {
    for row in web.formatDistance {
      #expect(Distance(metres: row.distanceM).label(in: row.unit) == row.out)
    }
    for row in web.distanceForms {
      let forms = Distance(metres: row.distanceM).forms(in: row.unit)
      #expect(forms.shown == row.shown)
      #expect(forms.said == row.said)
    }
  }

  @Test func `a whole distance is the web's`() {
    for row in web.wholeDistanceForms {
      let forms = Distance(metres: row.distanceM).wholeForms(in: row.unit)
      #expect(forms == Forms(shown: row.shown, said: row.said))
    }
  }

  @Test func `a tenth is rounded from the exact value`() {
    // 0.15 is a little under itself in binary and 0.35 too, so `toFixed`
    // takes both down though ten times each is a half exactly.
    #expect(Distance(metres: 150).label(in: .kilometres) == "0.1km")
    #expect(Distance(metres: 350).label(in: .kilometres) == "0.3km")
    #expect(Distance(metres: 550).label(in: .kilometres) == "0.6km")
  }

  @Test func `a wind is the web's`() {
    for row in web.formatWind {
      #expect(Wind(kph: row.windKph).label(in: row.unit) == row.out)
    }
  }

  @Test func `a duration is the web's, drawn and said`() {
    for row in web.formatDuration {
      #expect(RunDuration(seconds: row.durationS).clock == row.out)
    }
    for row in web.spokenDuration {
      #expect(RunDuration(seconds: row.durationS).spoken == row.out)
    }
  }

  @Test func `a pace is the web's, and there is none without a distance`() {
    for row in web.formatPace {
      let pace = Pace(RunDuration(seconds: row.durationS), over: Distance(metres: row.distanceM))
      #expect(pace?.forms(in: row.unit).shown == row.out)
    }
    for row in web.paceForms {
      let pace = Pace(RunDuration(seconds: row.durationS), over: Distance(metres: row.distanceM))
      #expect(pace?.forms(in: row.unit).shown == row.shown)
      #expect(pace?.forms(in: row.unit).said == row.said)
    }
  }

  @Test func `a pace's unit is the web's`() {
    for row in web.paceUnit {
      #expect(row.unit.per.shown == row.shown)
      #expect(row.unit.per.said == row.said)
    }
  }
}
