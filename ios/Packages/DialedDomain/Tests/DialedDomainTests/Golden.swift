import DialedDomain
import Foundation
import Testing

/// The web's answers, one file a subject (design 381). A field here is a
/// group of vectors, and `GoldenFilesTests` fails on a group with no field.
struct Golden<File: Decodable> {
  let file: File
  let groups: Set<String>

  init(_ name: String) throws {
    let url = try #require(
      Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Golden")
    )
    let data = try Data(contentsOf: url)
    file = try JSONDecoder().decode(File.self, from: data)
    let json = try JSONSerialization.jsonObject(with: data)
    groups = try Set(#require(json as? [String: Any]).keys)
  }

  /// The groups this file's type reads.
  var read: Set<String> {
    Set(Mirror(reflecting: file).children.compactMap(\.label))
  }
}

extension Audience: Decodable {}
extension WritableAudience: Decodable {}

struct MeasuresFile: Decodable {
  struct DistanceLabel: Decodable { let distanceM: Double, unit: DistanceUnit, out: String }
  struct DistanceForms: Decodable { let distanceM: Double, unit: DistanceUnit, shown: String, said: String }
  struct WindLabel: Decodable { let windKph: Double, unit: DistanceUnit, out: String }
  struct Duration: Decodable { let durationS: Int, out: String }
  struct PaceLabel: Decodable { let durationS: Int, distanceM: Double, unit: DistanceUnit, out: String? }
  struct PaceForms: Decodable {
    let durationS: Int, distanceM: Double, unit: DistanceUnit, shown: String?, said: String?
  }

  struct PaceUnit: Decodable { let unit: DistanceUnit, shown: String, said: String }

  let formatDistance: [DistanceLabel]
  let distanceForms: [DistanceForms]
  let wholeDistanceForms: [DistanceForms]
  let formatWind: [WindLabel]
  let formatDuration: [Duration]
  let spokenDuration: [Duration]
  let formatPace: [PaceLabel]
  let paceForms: [PaceForms]
  let paceUnit: [PaceUnit]
}

struct ClosetFile: Decodable {
  struct TypeWord: Decodable { let type: String, out: String }
  struct CategoryWord: Decodable { let category: String, out: String }
  struct Group: Decodable { let group: String }

  let typeWords: [TypeWord]
  let categoryWords: [CategoryWord]
  let groups: [Group]
}

struct TemperatureFile: Decodable {
  struct WorksAtForms: Decodable {
    let lowC: Double?, highC: Double?, unit: TempUnit, shown: String?, said: String?
  }

  let worksAtForms: [WorksAtForms]
  struct Label: Decodable { let tempC: Double, unit: TempUnit, out: String }
  struct Whole: Decodable { let tempC: Double, unit: TempUnit, out: Int }
  struct Typed: Decodable { let value: Double, unit: TempUnit, out: Double }
  struct BandLabel: Decodable { let floorC: Double, unit: TempUnit, out: String }
  struct BandForms: Decodable { let floorC: Double, unit: TempUnit, shown: String, said: String }
  struct Floor: Decodable { let tempC: Double, out: Int }
  struct Middle: Decodable { let floorC: Double, out: Double }
  struct Stored: Decodable { let storedC: Double, out: Int }
  struct Offset: Decodable { let level: Int, unit: TempUnit, out: String }

  let formatTemp: [Label]
  let tempInUnit: [Whole]
  let unitToC: [Typed]
  let bandLabel: [BandLabel]
  let bandForms: [BandForms]
  let bandFloorC: [Floor]
  let bandMiddleC: [Middle]
  let bandFloorOf: [Stored]
  let thermalOffsetLabel: [Offset]
  let thermalOffsetSaid: [Offset]
}

struct DaysFile: Decodable {
  struct Label: Decodable { let epochSeconds: Double, timeZone: String, out: String }
  struct Zone: Decodable { let observed: String?, runner: String?, out: String? }
  struct Day: Decodable { let epochSeconds: Double, observed: String?, runner: String?, out: String }

  let dayLabel: [Label]
  let proseDayLabel: [Label]
  let clockLabel: [Label]
  let runZoneOf: [Zone]
  let runDayOf: [Day]
}

struct AudienceFile: Decodable {
  struct Row: Decodable { let stored: Audience, writable: WritableAudience, word: String, seenByStrangers: Bool }

  let audiences: [Row]
}

struct VerdictsFile: Decodable {
  struct Row: Decodable { let value: Int, token: String, label: String, fill: String, onFill: String, text: String }

  let verdictScale: [Row]
}
