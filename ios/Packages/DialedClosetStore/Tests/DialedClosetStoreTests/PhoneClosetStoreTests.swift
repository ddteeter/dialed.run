import DialedClosetStore
import DialedDomain
import DialedTestSupport
import Foundation
import Synchronization
import Testing

private struct NoAnswer: Error {}

private final class ToldCloset: ClosetSource {
  private struct State {
    var pieces: [ClosetPiece]? = []
    var units: Units?
    var during: (@Sendable () async -> Void)?
  }

  private let state = Mutex(State())

  func answer(_ pieces: [ClosetPiece]?, _ units: Units?) {
    state.withLock { state in
      state.pieces = pieces
      state.units = units
    }
  }

  func during(_ work: @escaping @Sendable () async -> Void) {
    state.withLock { $0.during = work }
  }

  func closet() async throws -> [ClosetPiece] {
    await state.withLock(\.during)?()
    guard let pieces = state.withLock(\.pieces) else { throw NoAnswer() }
    return pieces
  }

  func units() async throws -> Units {
    guard let units = state.withLock(\.units) else { throw NoAnswer() }
    return units
  }
}

final class PhoneClosetStoreTests {
  private static let piece = ClosetPiece(
    id: "1", name: "Tee", brand: nil, category: "top", type: nil, group: "tops",
    isRetired: false, isGeneric: true, isReading: false, worksAt: nil, record: nil, photo: nil
  )
  private static let metric = Units(temperature: .celsius, distance: .kilometres)
  private static let noon = Date(timeIntervalSince1970: 1_800_000_000)

  private let source = ToldCloset()
  private let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
  private let store: PhoneClosetStore

  init() {
    store = Self.store(source, folder)
    source.answer([Self.piece], Self.metric)
  }

  deinit {
    try? FileManager.default.removeItem(at: folder)
  }

  private static func store(_ source: ToldCloset, _ folder: URL) -> PhoneClosetStore {
    PhoneClosetStore(source: source, file: folder.appending(path: "closet"), clock: FixedClock(noon))
  }

  @Test func `an answer is dated, and kept for the next start`() async throws {
    #expect(await store.saved() == nil)
    let copy = try await store.read()
    #expect(copy == SavedCloset(pieces: [Self.piece], units: Self.metric, readAt: Self.noon))
    #expect(await Self.store(source, folder).saved() == copy)
  }

  @Test func `the copy is left out of backups`() async throws {
    _ = try await store.read()
    let file = folder.appending(path: "closet")
    #expect(try file.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
  }

  @Test func `no answer throws, and the copy stays`() async throws {
    _ = try await store.read()
    source.answer(nil, Self.metric)
    await #expect(throws: NoAnswer.self) { try await store.read() }
    #expect(await store.saved() != nil)
  }

  @Test func `units that cannot be read are the last ones, never a guess`() async throws {
    source.answer([Self.piece], nil)
    await #expect(throws: NoAnswer.self) { try await store.read() }
    source.answer([Self.piece], Self.metric)
    _ = try await store.read()
    source.answer([], nil)
    #expect(try await store.read().units == Self.metric)
    #expect(await store.saved()?.pieces.isEmpty == true)
  }

  @Test func `forgetting removes the copy, and does nothing twice`() async throws {
    try await store.forgetAll()
    _ = try await store.read()
    try await store.forgetAll()
    #expect(await store.saved() == nil)
  }

  @Test func `an answer on its way when all was forgotten is not kept or shown`() async throws {
    let store = store
    source.during { try? await store.forgetAll() }
    await #expect(throws: CancellationError.self) { try await store.read() }
    #expect(await store.saved() == nil)
  }

  @Test func `a file it cannot read is no copy`() async throws {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    try Data("{}".utf8).write(to: folder.appending(path: "closet"))
    #expect(await store.saved() == nil)
  }

  @Test func `a phone with no room still shows the answer`() async throws {
    // A file where the folder would go.
    try Data().write(to: folder)
    #expect(try await store.read().pieces == [Self.piece])
    #expect(await store.saved() == nil)
  }
}
