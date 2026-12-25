import DialedDomain
import Testing

struct TemperatureTests {
  private let web: TemperatureFile

  init() throws {
    web = try Golden("temperature").file
  }

  @Test func `a temperature is the web's in both units`() {
    for row in web.formatTemp {
      #expect(Temperature(celsius: row.tempC).label(in: row.unit) == row.out)
    }
    for row in web.tempInUnit {
      #expect(Temperature(celsius: row.tempC).whole(in: row.unit) == row.out)
    }
  }

  @Test func `a number a runner set is stored as the web stores it`() {
    for row in web.unitToC {
      #expect(Temperature(row.value, in: row.unit).celsius == row.out)
    }
  }

  @Test(arguments: TempUnit.allCases)
  func `every whole degree a runner sets comes back as itself`(unit: TempUnit) {
    for value in -60 ... 130 {
      #expect(Temperature(Double(value), in: unit).whole(in: unit) == value)
    }
  }

  @Test func `a band is the web's`() {
    for row in web.bandFloorC {
      #expect(Band(containing: Temperature(celsius: row.tempC)).floorC == row.out)
    }
    for row in web.bandLabel {
      let band = Band(containing: Temperature(celsius: row.floorC))
      #expect(band.forms(in: row.unit).shown == row.out)
    }
    for row in web.bandForms {
      let forms = Band(containing: Temperature(celsius: row.floorC)).forms(in: row.unit)
      #expect(forms.shown == row.shown)
      #expect(forms.said == row.said)
    }
  }

  @Test func `a band a runner picked is stored as its middle and read back`() {
    for row in web.bandMiddleC {
      let band = Band(containing: Temperature(celsius: row.floorC))
      #expect(band.middle.celsius == row.out)
    }
    for row in web.bandFloorOf {
      #expect(Band(containing: Temperature(celsius: row.storedC)).floorC == row.out)
    }
  }

  @Test func `what a piece works at is the web's`() {
    for row in web.worksAtForms {
      let forms = WorksAt(lowC: row.lowC, highC: row.highC)?.forms(in: row.unit)
      #expect(forms?.shown == row.shown)
      #expect(forms?.said == row.said)
    }
  }

  @Test func `an offset is the web's, drawn and said`() {
    for row in web.thermalOffsetLabel {
      #expect(ThermalOffset(level: row.level).forms(in: row.unit).shown == row.out)
    }
    for row in web.thermalOffsetSaid {
      #expect(ThermalOffset(level: row.level).forms(in: row.unit).said == row.out)
    }
  }
}
