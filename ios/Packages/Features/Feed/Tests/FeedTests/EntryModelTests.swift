import DialedAPI
import DialedDomain
import DialedMedia
import DialedTestSupport
import Feed
import Foundation
import Synchronization
import Testing

/// Answers one run as told, and its photos.
private final class ToldEntry: EntrySource, PhotoSource {
  private struct State {
    var answer: Result<Entry, any Error>
    var asked: [String] = []
    var during: (@Sendable () async -> Void)?
  }

  private let state: Mutex<State>

  init(_ entry: Entry) {
    state = Mutex(State(answer: .success(entry)))
  }

  var asked: [String] {
    state.withLock(\.asked)
  }

  func answer(_ answer: Result<Entry, any Error>) {
    state.withLock { $0.answer = answer }
  }

  /// Runs `work` once, while the next answer is on its way.
  func during(_ work: @escaping @Sendable () async -> Void) {
    state.withLock { $0.during = work }
  }

  func entry(_ id: String) async throws -> Entry {
    let during = state.withLock { state in
      state.asked.append(id)
      defer { state.during = nil }
      return state.during
    }
    await during?()
    return try state.withLock(\.answer).get()
  }

  func units() async throws -> Units {
    Units(temperature: .fahrenheit, distance: .miles)
  }

  func bytes(of address: PhotoAddress) async throws -> Data {
    Data("\(address)".utf8)
  }
}

@MainActor
final class EntryModelTests {
  private let run = Entry(
    post: post("K1"), duration: RunDuration(seconds: 4212), isJudged: true, tags: [], pieces: []
  )
  private let source: ToldEntry
  private let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
  private var gates = 0

  init() {
    source = ToldEntry(run)
  }

  deinit {
    try? FileManager.default.removeItem(at: folder)
  }

  private func model() -> EntryModel {
    EntryModel(
      "K1", source: source,
      photos: PhotoLoader(source: source, folder: folder, clock: FixedClock(runStart))
    ) { [weak self] in self?.gates += 1 }
  }

  @Test func `it shows the run it was opened for`() async {
    let model = model()
    #expect(model.screen == .entry)
    #expect(model.shown == nil)
    #expect(model.openPhoto == nil)
    model.open(photo: 1)
    #expect(model.openPhoto?.id == 1)
    source.during { await #expect(model.isLoading) }
    await model.load()
    #expect(!model.isLoading)
    #expect(model.shown?.title.shown == "@dana_k")
    #expect(model.notice == nil)
    #expect(source.asked == ["K1"])
  }

  @Test func `a verdict given while the run is being read has it read again`() async {
    let model = model()
    let (reading, isReading) = AsyncStream.makeStream(of: Void.self)
    source.during {
      isReading.finish()
      for _ in 0 ..< 100 {
        await Task.yield()
      }
    }
    model.judge()
    let closed = Task {
      for await _ in reading {}
      await model.pageClosed()
    }
    await model.load()
    await closed.value
    #expect(source.asked == ["K1", "K1"])
    #expect(model.reads == 2)
  }

  @Test func `a read that fails says why, each time, until one succeeds`() async {
    let model = model()
    source.answer(.failure(APIFailure.unreachable))
    await model.load()
    await model.load()
    #expect(model.notice == .failure(.connectionDropped))
    #expect(model.failures == 2)
    #expect(model.shown == nil)
    #expect(gates == 0)

    source.answer(.success(run))
    await model.load()
    #expect(model.notice == nil)
    #expect(model.shown != nil)
  }

  @Test func `a later read that fails keeps the run on screen`() async {
    let model = model()
    await model.load()
    source.answer(.failure(APIFailure.unreadable(status: 500)))
    await model.load()
    #expect(model.shown != nil)
    #expect(model.notice == .failure(.ourEnd))
  }

  @Test func `a read that was called off is not a failure`() async {
    let model = model()
    source.answer(.failure(CancellationError()))
    await model.load()
    #expect(model.notice == nil)
    #expect(model.failures == 0)
  }

  @Test func `a refusal for something unfinished asks the root`() async {
    let body = #"{"code":"TERMS_NOT_ACCEPTED","status":403,"title":"No"}"#
    let refusal = APIFailure(
      status: 403, contentType: "application/problem+json", body: Data(body.utf8)
    )
    source.answer(.failure(refusal))
    await model().load()
    #expect(gates == 1)
  }

  @Test func `a run that is not there is gone, which is no failure`() async {
    let model = model()
    let body = #"{"code":"NOT_FOUND","status":404,"title":"No"}"#
    source.answer(.failure(APIFailure(
      status: 404, contentType: "application/problem+json", body: Data(body.utf8)
    )))
    #expect(!model.isGone)
    await model.load()
    #expect(model.isGone)
    #expect(model.notice == nil)
    #expect(model.failures == 0)
  }

  @Test func `its verdict and its shops open on the website`() throws {
    let model = model()
    #expect(model.page == nil)
    model.judge()
    #expect(model.page == .verdict(id: "K1"))
    let shop = try #require(ShopSite("https://shop.test/tee"))
    model.openShop(shop)
    #expect(model.page == .shop(shop.link))
  }

  @Test func `only a page that may change the run reads it again`() async throws {
    let model = model()
    await model.load()
    #expect(model.reads == 1)
    try model.openShop(#require(ShopSite("https://shop.test/tee")))
    await model.pageClosed()
    #expect(source.asked == ["K1"])
    model.judge()
    await model.pageClosed()
    #expect(source.asked == ["K1", "K1"])
    #expect(model.reads == 2)
    await model.pageClosed()
    #expect(model.reads == 2)
  }

  @Test(arguments: [
    (true, EntryCopy.changeOrDelete, RunWebPage.run(id: "K1")), (false, .report, .report(id: "K1"))
  ])
  func `the last row changes the runner's own run, and reports another's`(
    isOwn: Bool, name: EntryCopy, page: RunWebPage
  ) async throws {
    source.answer(.success(Entry(
      post: post("K1", isOwn: isOwn), duration: RunDuration(seconds: 4212), isJudged: true,
      tags: [], pieces: []
    )))
    let model = model()
    await model.load()
    let action = try #require(model.shown?.action)
    #expect(action.name == .entry(name))
    model.open(action)
    #expect(model.page == page)
  }

  @Test func `a photo is its bytes`() async throws {
    let address = PhotoAddress.kit(id: "K1", photo: "a")
    #expect(try await model().photo(address) == Data("\(address)".utf8))
  }
}
