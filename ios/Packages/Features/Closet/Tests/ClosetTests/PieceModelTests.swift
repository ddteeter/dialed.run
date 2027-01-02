@testable import Closet
import DialedAPI
import DialedDomain
import DialedMedia
import DialedTestSupport
import Foundation
import Synchronization
import Testing

/// Answers as told, for a piece and its photo.
private final class ToldPiece: PieceSource, PhotoSource {
  private struct State {
    var answer: Result<PieceDetail, any Error>
    var asked: [String] = []
    var during: (@Sendable () async -> Void)?
  }

  private let state: Mutex<State>

  init(_ detail: PieceDetail) {
    state = Mutex(State(answer: .success(detail)))
  }

  var asked: [String] {
    state.withLock(\.asked)
  }

  func fail(_ failure: any Error) {
    state.withLock { $0.answer = .failure(failure) }
  }

  func answer(_ detail: PieceDetail) {
    state.withLock { $0.answer = .success(detail) }
  }

  func during(_ work: @escaping @Sendable () async -> Void) {
    state.withLock { $0.during = work }
  }

  func piece(_ id: String) async throws -> PieceDetail {
    let during = state.withLock { state in
      state.asked.append(id)
      return state.during
    }
    await during?()
    return try state.withLock(\.answer).get()
  }

  func bytes(of address: PhotoAddress) async throws -> Data {
    Data("\(address)".utf8)
  }
}

private func refused(_ code: String) -> APIFailure {
  let body = #"{"code":"\#(code)","status":403,"title":"No"}"#
  return APIFailure(status: 403, contentType: "application/problem+json", body: Data(body.utf8))
}

@MainActor
final class PieceModelTests {
  private static let known = ClosetPiece(
    id: "P1", name: "Rover", brand: "Janji", category: "top", type: "halfZip", group: "tops",
    isRetired: false, isGeneric: false, isReading: false, worksAt: nil, record: nil, photo: nil
  )
  private static let full = PieceDetail(
    piece: known, retiredAt: nil, size: "M", color: .init(name: "navy"), visibility: nil,
    stated: .init(), effective: .init(), composition: nil, isProduct: true, shop: .init()
  )

  private let source = ToldPiece(full)
  private let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
  private var asked = 0

  deinit {
    try? FileManager.default.removeItem(at: folder)
  }

  private func model() -> PieceModel {
    PieceModel(
      Self.known, in: Units(temperature: .fahrenheit, distance: .miles), source: source,
      photos: PhotoLoader(source: source, folder: folder, clock: FixedClock(.distantPast)),
      zone: .gmt
    ) { [weak self] in self?.asked += 1 }
  }

  private func page(of model: PieceModel) throws -> PiecePage {
    guard case let .piece(page) = model.content else {
      throw APIFailure.unreachable
    }
    return page
  }

  @Test func `it opens on what the closet knows`() throws {
    let model = model()
    #expect(model.screen == .pieceDetail)
    #expect(try page(of: model).name == "Janji Rover")
    #expect(try page(of: model).kind.shown == "Top · Half-zip")
    #expect(model.isPartial)
    #expect(model.cause == nil && model.page == nil && !model.isDone)
  }

  @Test func `then it shows what the server says`() async throws {
    let model = model()
    await model.load()
    #expect(source.asked == ["P1"])
    #expect(try page(of: model).kind.shown == "Top · Half-zip · M")
    #expect(!model.isPartial)
    #expect(model.reads == 1)
  }

  @Test func `a photo changed while it is read is read after`() async {
    let model = model()
    source.during { [source] in
      source.during {}
      await model.photoChanged()
    }
    await model.load()
    #expect(source.asked.count == 2)
    #expect(!model.isDone)
  }

  @Test func `with no connection what is known stays, with the reason`() async throws {
    let model = model()
    source.fail(APIFailure.unreachable)
    await model.load()
    #expect(try page(of: model).name == "Janji Rover")
    #expect(model.isPartial)
    #expect(model.cause?.text == "Your connection dropped.")
    #expect(model.failures == 1)
    await model.load()
    #expect(model.failures == 2)
    source.answer(Self.full)
    await model.load()
    #expect(model.cause == nil && !model.isPartial)
    #expect(asked == 0)
  }

  @Test func `our own failure says so`() async {
    let model = model()
    source.fail(refused("INTERNAL"))
    await model.load()
    #expect(model.cause?.text == "Our end failed. Your closet is fine.")
    #expect(asked == 0)
  }

  @Test(arguments: ["TERMS_NOT_ACCEPTED", "ACCOUNT_LEAVING"])
  func `something to finish first is the root's to show`(code: String) async {
    let model = model()
    source.fail(refused(code))
    await model.load()
    #expect(asked == 1)
  }

  @Test func `a piece that is not there says so, and the screen stays`() async {
    let model = model()
    source.fail(APIFailure.unreachable)
    await model.load()
    source.fail(refused("NOT_FOUND"))
    await model.load()
    #expect(model.content == .gone)
    #expect(model.cause == nil && !model.isPartial && !model.isDone)
  }

  @Test func `one deleted on the website has nothing to stay for`() async {
    let model = model()
    await model.pageClosed()
    #expect(source.asked == ["P1"])
    #expect(!model.isDone)
    source.fail(refused("NOT_FOUND"))
    await model.pageClosed()
    #expect(model.isDone)
  }

  @Test func `a read that was called off says nothing`() async {
    let model = model()
    source.fail(CancellationError())
    await model.load()
    #expect(model.cause == nil && model.failures == 0 && model.isPartial)
    source.answer(Self.full)
    await model.load()
    #expect(!model.isPartial)
  }

  @Test func `one read runs at a time`() async {
    let model = model()
    source.during {
      await #expect(model.isLoading)
      await model.load()
    }
    await model.load()
    #expect(source.asked.count == 1)
    #expect(!model.isLoading)
  }

  @Test func `one deleted while a read is on its way is read again`() async {
    let model = model()
    source.during { @MainActor [source] in
      if source.asked.count == 1 {
        await model.pageClosed()
      } else {
        source.fail(refused("NOT_FOUND"))
      }
    }
    await model.load()
    #expect(source.asked.count == 2)
    #expect(model.content == .gone && model.isDone)
  }

  @Test func `a read that failed says nothing where another follows`() async {
    let model = model()
    source.fail(APIFailure.unreachable)
    source.during { @MainActor [source] in
      if source.asked.count == 1 {
        await model.pageClosed()
      }
    }
    await model.load()
    #expect(source.asked.count == 2)
    #expect(model.failures == 1)
  }

  @Test func `its photo comes from the loader`() async throws {
    let address = PhotoAddress.piece(id: "P1", size: .full, version: "v1")
    #expect(try await model().photo(address) == Data("\(address)".utf8))
  }
}
