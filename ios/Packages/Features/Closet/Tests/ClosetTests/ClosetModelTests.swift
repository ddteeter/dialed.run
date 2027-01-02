import Closet
import DialedAPI
import DialedDomain
import DialedMedia
import DialedTestSupport
import Foundation
import Synchronization
import Testing

/// A photo's bytes are its address.
private struct EchoPhotos: PhotoSource {
  func bytes(of address: PhotoAddress) async throws -> Data {
    Data("\(address)".utf8)
  }
}

private func piece(
  _ id: String = "1", type: String? = "halfZip", isRetired: Bool = false, isGeneric: Bool = false,
  isReading: Bool = false, worksAt: WorksAt? = nil, record: ClosetPiece.Record? = nil,
  photo: ClosetPiece.Photo? = nil
) -> ClosetPiece {
  ClosetPiece(
    id: id, name: "Rover", brand: "Janji", category: "top", type: type, group: "tops",
    isRetired: isRetired, isGeneric: isGeneric, isReading: isReading, worksAt: worksAt,
    record: record, photo: photo
  )
}

private func refused(_ code: String) -> APIFailure {
  let body = #"{"code":"\#(code)","status":403,"title":"No"}"#
  return APIFailure(status: 403, contentType: "application/problem+json", body: Data(body.utf8))
}

@MainActor
final class ClosetModelTests {
  /// Saturday 2026-12-19, 12:12 in UTC, and 6:12 AM in Chicago.
  private static let morning = Date(timeIntervalSince1970: 1_797_682_320)

  private let store = FakeClosetStore(
    units: Units(temperature: .fahrenheit, distance: .miles), readAt: morning
  )
  private let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
  private var asked = 0

  deinit {
    try? FileManager.default.removeItem(at: folder)
  }

  private func model(at now: Date = morning) throws -> ClosetModel {
    let clock = FixedClock(now)
    return try ClosetModel(
      store: store,
      photos: PhotoLoader(source: EchoPhotos(), folder: folder, clock: clock),
      clock: clock, zone: #require(TimeZone(identifier: "America/Chicago"))
    ) { [weak self] in self?.asked += 1 }
  }

  private func tiles(_ pieces: ClosetPiece...) async throws -> [ClosetTile] {
    await store.answer(pieces)
    let model = try model()
    await model.load()
    guard case let .pieces(shelf) = model.content else {
      Issue.record("no tiles: \(model.content)")
      return []
    }
    return shelf.tiles
  }

  @Test func `nothing is known before the first read`() throws {
    let model = try model()
    #expect(model.screen == .closet)
    #expect(model.content == .loading)
    #expect(model.title == Forms("Closet"))
    #expect(model.opened == nil && model.adding == nil)
  }

  @Test func `a closet with nothing in it says so`() async throws {
    let model = try model()
    await model.load()
    #expect(model.content == .empty)
    #expect(
      model.title == Forms(shown: "[Nothing in here yet]", said: "Closet, Nothing in here yet")
    )
    #expect(!model.isLoading)
  }

  @Test func `the title counts the pieces not retired`() async throws {
    let model = try model()
    await store.answer([piece(isRetired: true)])
    await model.load()
    guard case let .pieces(shelf) = model.content else {
      Issue.record("\(model.content)")
      return
    }
    #expect(shelf.tiles.isEmpty && !shelf.isNoMatch)
    #expect(model.title.shown == "0 pieces")
    await store.answer([piece("1"), piece("2", isRetired: true)])
    await model.load()
    #expect(model.title == Forms(shown: "1 piece", said: "Closet, 1 piece"))
  }

  @Test func `a piece with nothing yet is its name and its word`() async throws {
    let tile = try #require(await tiles(piece()).first)
    #expect(tile.id == "1")
    #expect(tile.name == "Janji Rover")
    #expect(tile.word?.text == "Half-zip")
    #expect(tile.photo == nil)
    #expect(tile.tags.isEmpty)
    #expect(tile.record == [Forms("No runs yet")])
    #expect(tile.range == nil)
  }

  @Test func `a piece says how it has done, in the runner's units`() async throws {
    let tiles = try await tiles(
      piece(
        "1", worksAt: WorksAt(lowC: 3.3, highC: 7.8),
        record: .init(runs: 20, judged: 17, dialed: 3, warm: 0, cold: 0, metres: 175_000)
      ),
      piece("2", record: .init(runs: 1, judged: 1, dialed: 1, warm: 0, cold: 0, metres: 1609.34)),
      piece("3", record: .init(runs: 1, judged: 0, dialed: 0, warm: 0, cold: 0, metres: 0))
    )
    #expect(tiles.map(\.record) == [
      [
        Forms(shown: "3/17 dialed", said: "3 of 17 runs dialed"),
        Forms(shown: "109 mi", said: "109 miles")
      ],
      [Forms(shown: "1/1 dialed", said: "1 of 1 run dialed"), Forms(shown: "1 mi", said: "1 mile")],
      [Forms("No verdict yet")]
    ])
    #expect(tiles.first?.range == Forms(shown: "38–46°", said: "38 to 46 degrees"))
  }

  @Test func `its tags say what it is waiting for`() async throws {
    let tiles = try await tiles(
      piece("1", isGeneric: true, isReading: true, photo: .init(version: "v1", isChecking: true)),
      piece("2", photo: .init(version: nil, isChecking: false))
    )
    #expect(tiles.map(\.tags) == [
      [
        Forms("Generic"), Forms("Reading"),
        Forms(shown: "Checking", said: "Being checked, other runners can't see this photo")
      ],
      []
    ])
    #expect(tiles.map(\.photo) == [
      .piece(id: "1", size: .card, version: "v1"), .piece(id: "2", size: .card, version: nil)
    ])
  }

  @Test func `what is asked for narrows the list, in the runner's units`() async throws {
    let model = try model()
    model.ask(for: 40 ... 50)
    #expect(model.filter == ClosetFilter(), "nothing is known yet")
    await store.answer([
      piece("1", worksAt: WorksAt(lowC: 0, highC: 10)), piece("2", worksAt: WorksAt(lowC: 20, highC: 30))
    ])
    await model.load()
    model.ask(for: 32 ... 60)
    #expect(model.title.shown == "1 piece")
    #expect(model.filter.worksAt?.forms(in: .fahrenheit).shown == "under 60°")
    model.filter.group = "tops"
    #expect(model.title == Forms(shown: "1 · Tops", said: "Closet, 1, Tops"))
    model.filter.clear()
    await store.answer([piece()])
    await model.load()
    model.ask(for: 32 ... 60)
    #expect(model.filter == ClosetFilter(), "no piece says where it works")
  }

  @Test func `a photo is the loader's`() async throws {
    let address = PhotoAddress.piece(id: "1", size: .card, version: "v1")
    #expect(try await model().photo(address) == Data("\(address)".utf8))
  }

  @Test func `with no signal and no copy there is only the reason`() async throws {
    await store.fail(with: APIFailure.unreachable)
    let model = try model()
    await model.load()
    #expect(model.content == .nothing)
    #expect(model.title == Forms("Closet"))
    #expect(model.notice?.cause.text == "Your connection dropped.")
    #expect(model.notice?.age == nil)
    #expect(model.failures == 1)
    #expect(asked == 0)
  }

  @Test(arguments: [(60.0, "From today, 6:12 AM"), (86400, "From Sat, Dec 19, 6:12 AM")])
  func `with no signal the copy is shown, with its time`(
    later: TimeInterval, age: String
  ) async throws {
    _ = try await tiles(piece())
    await store.fail(with: APIFailure.unreachable)
    let model = try model(at: Self.morning + later)
    await model.load()
    #expect(model.title.shown == "1 piece")
    #expect(model.notice?.age == age)
    await store.answer([])
    await model.load()
    #expect(model.notice == nil)
    #expect(model.content == .empty)
  }

  @Test func `the copy is shown while the server is asked`() async throws {
    _ = try await tiles(piece())
    let model = try model(at: Self.morning + 60)
    let seen = Mutex<[String]>([])
    await store.during {
      let title = await model.title.shown
      seen.withLock { $0.append(title) }
      // A second press while it is on its way asks nothing.
      await model.load()
    }
    await model.load()
    #expect(seen.withLock { $0.first } == "1 piece")
    #expect(await store.reads == 2)
  }

  @Test func `a change while the server is asked is read after it`() async throws {
    let model = try model()
    await store.fail(with: APIFailure.unreachable)
    let store = store
    let isFirst = Mutex(true)
    await store.during {
      let first = isFirst.withLock { isFirst in
        defer { isFirst = false }
        return isFirst
      }
      if first {
        await model.refresh()
      } else {
        await store.answer([piece()])
      }
    }
    await model.load()
    #expect(await store.reads == 2)
    #expect(model.title.shown == "1 piece")
    // The first read failed, and nothing was said of it.
    #expect(model.failures == 0)
    #expect(model.reads == 1)
  }

  @Test func `coming back reads the closet again`() async throws {
    let model = try model()
    await model.load()
    await store.answer([piece()])
    await model.refresh()
    #expect(model.title.shown == "1 piece")
    #expect(await store.reads == 2)
    #expect(model.reads == 2)
  }

  @Test(arguments: [
    ("TERMS_NOT_ACCEPTED", 1), ("ACCOUNT_LEAVING", 1), ("INTERNAL", 0), ("AUTH_REQUIRED", 0)
  ])
  func `a refusal for something unfinished asks the root`(code: String, times: Int) async throws {
    await store.fail(with: refused(code))
    let model = try model()
    await model.load()
    #expect(model.notice?.cause.text == "Our end failed. Your closet is fine.")
    #expect(asked == times)
  }

  @Test func `a cancelled read says nothing`() async throws {
    await store.fail(with: CancellationError())
    let model = try model()
    await model.load()
    #expect(model.content == .loading)
    #expect(model.failures == 0)
  }

  @Test func `a tile opens its piece, in the runner's units`() async throws {
    await store.answer([piece("1"), piece("2")])
    let model = try model()
    model.open("2")
    #expect(model.opened == nil, "nothing is known yet")
    await model.load()
    model.open("3")
    #expect(model.opened == nil, "no such piece")
    model.open("2")
    #expect(model.opened?.piece == piece("2"))
    #expect(model.opened?.units.temperature == .fahrenheit)
    let first = try #require(model.opened)
    model.open("1")
    #expect(model.opened != first)
    #expect(Set([first, model.opened]).count == 2)
  }

  @Test func `a piece is added beside every piece there is, retired ones too`() async throws {
    let model = try model()
    model.add()
    #expect(model.adding == nil, "nothing is known yet")
    await store.answer([piece("1"), piece("2", isRetired: true)])
    await model.load()
    model.add()
    #expect(model.adding?.pieces.map(\.id) == ["1", "2"])
    #expect(model.adding?.units.distance == .miles)
    #expect(model.adding?.id == .addByLink)
  }
}

/// What shows while a read is on its way, and what asks for one.
extension ClosetModelTests {
  @Test func `with no copy, Try again shows that a read is on its way`() async throws {
    await store.fail(with: APIFailure.unreachable)
    let model = try model()
    await model.load()
    #expect(model.content == .nothing && !model.isLoading)
    var seen: [ClosetModel.Content] = []
    var cause: [CopyKey?] = []
    await store.during { [weak model] in
      await MainActor.run {
        seen.append(model?.content ?? .empty)
        cause.append(model?.notice?.cause)
      }
    }
    await model.load()
    #expect(seen == [.loading])
    #expect(cause == [.failure(.connectionDropped)], "the reason stays, with its button")
    #expect(model.content == .nothing)
  }

  @Test func `a photo that lands once Add a piece is closed is read`() async throws {
    let model = try model()
    await model.load()
    model.add()
    await model.photoLanded()
    #expect(await store.reads == 1, "closing it reads the closet")
    model.adding = nil
    await model.photoLanded()
    #expect(await store.reads == 2)
  }
}
