@testable import DialedDomain
import Foundation
import Testing

private func piece(
  _ id: String = "1", brand: String? = "Janji", category: String = "top", type: String? = nil,
  group: String = "tops", isRetired: Bool = false, isGeneric: Bool = false,
  record: ClosetPiece.Record? = .init(runs: 3, judged: 2, dialed: 1, metres: 9)
) -> ClosetPiece {
  ClosetPiece(
    id: id, name: "Rover Half-zip", brand: brand, category: category, type: type, group: group,
    isRetired: isRetired, isGeneric: isGeneric, isReading: false,
    worksAt: WorksAt(lowC: 3, highC: 8), record: record,
    photo: .init(version: "v1", isChecking: false)
  )
}

struct ClosetPieceTests {
  private let web: ClosetFile

  init() throws {
    web = try Golden("closet").file
  }

  @Test func `a piece is its brand and name, and a starter its name alone`() {
    #expect(piece().label == "Janji Rover Half-zip")
    #expect(piece(brand: nil).label == "Rover Half-zip")
    #expect(piece(isGeneric: true).label == "Rover Half-zip")
  }

  @Test func `its word is the web's for its type, or else its category`() {
    for row in web.typeWords {
      #expect(piece(type: row.type).word?.text == row.out)
    }
    for row in web.categoryWords {
      #expect(piece(category: row.category).word?.text == row.out)
      #expect(piece(category: row.category, type: "poncho").word?.text == row.out)
    }
    #expect(piece(category: "umbrella").word == nil)
    #expect(web.typeWords.count == GarmentCopy.types.count)
    #expect(web.categoryWords.count == GarmentCopy.categories.count)
  }

  @Test func `retired pieces are last, and each half is in the web's groups`() {
    #expect(web.groups.map(\.group) == ClosetOrder.groups)
    let pieces = [
      piece("retired shoe", group: "shoes", isRetired: true),
      piece("unknown", group: "capes"),
      piece("shoe", group: "shoes"),
      piece("retired top", isRetired: true),
      piece("top B"),
      piece("top A"),
      piece("retired unknown", group: "capes", isRetired: true)
    ]
    #expect(
      ClosetOrder.sorted(pieces).map(\.id) == [
        "top B", "top A", "shoe", "unknown", "retired top", "retired shoe", "retired unknown"
      ]
    )
  }

  @Test func `a piece is the same after it is kept and read back`() throws {
    let kept = try JSONEncoder().encode(piece())
    #expect(try JSONDecoder().decode(ClosetPiece.self, from: kept) == piece())
  }

  @Test func `the words of its record count what was judged`() {
    #expect(piece().dialed == Forms(shown: "1/2 dialed", said: "1 of 2 runs dialed"))
    #expect(piece(record: nil).dialed == Forms("No runs yet"))
    let unjudged = ClosetPiece.Record(runs: 1, judged: 0, dialed: 0, metres: 9)
    #expect(piece(record: unjudged).dialed == Forms("No verdict yet"))
  }

  @Test func `units are the same after they are kept and read back`() throws {
    let units = Units(temperature: .celsius, distance: .miles)
    let kept = try JSONEncoder().encode(units)
    #expect(try JSONDecoder().decode(Units.self, from: kept) == units)
  }

  @Test func `a copy is from today, or from its day`() {
    let morning = Date(timeIntervalSince1970: 1_797_682_320)
    let days = [0, 86400].map { later in
      RunDay(startedAt: morning + later, observedZone: nil, runnerZone: "America/Chicago")
    }
    #expect(CopyKey.savedCopy(from: days[0], today: days[0]) == "From today, 6:12 AM")
    #expect(CopyKey.savedCopy(from: days[0], today: days[1]) == "From Sat, Dec 19, 6:12 AM")
  }

  @Test func `each page of the website is its own`() {
    #expect(Set(WebPage.allCases.map(\.id)).count == WebPage.allCases.count)
    #expect(WebPage.username.id == "/onboarding/handle")
  }

  @Test func `a page that turns a visitor away is reached through log-in`() throws {
    let website = try #require(URL(string: "https://app.dialed.run"))
    let addresses = WebPage.allCases.map { $0.address(on: website).absoluteString }
    #expect(addresses == [
      "/auth/signup", "/account/forgot", "/privacy", "/onboarding/handle",
      "/auth/login?redirect=/account/terms", "/auth/login?redirect=/",
      "/auth/login?redirect=/account/leaving", "/closet/new",
      "/auth/login?redirect=/runs/new", "/feed", "/call", "/auth/login?redirect=/runs",
      "/feed/me", "/onboarding/settings", "/terms"
    ].map { "https://app.dialed.run\($0)" })
  }
}
