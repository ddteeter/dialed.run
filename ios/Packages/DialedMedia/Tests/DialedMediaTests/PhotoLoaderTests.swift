import DialedAPI
@testable import DialedMedia
import DialedPlatform
import Foundation
import Synchronization
import Testing

/// A clock the test moves.
private final class HandClock: Clock {
  private let instant = Mutex(Date(timeIntervalSince1970: 1_800_000_000))

  func now() -> Date {
    instant.withLock { $0 }
  }

  func move(by seconds: TimeInterval) {
    instant.withLock { $0 += seconds }
  }
}

/// Answers as told, and counts the times it was asked. `during` runs while
/// the answer is on its way.
private final class ToldSource: PhotoSource {
  typealias Answer = Result<Data, any Error>
  private struct State {
    var answer: Answer
    var asked = 0
    var during: (@Sendable () async -> Void)?
  }

  private let state: Mutex<State>

  init(_ text: String) {
    state = Mutex(State(answer: .success(Data(text.utf8))))
  }

  var asked: Int {
    state.withLock { $0.asked }
  }

  func answer(_ answer: Answer) {
    state.withLock { $0.answer = answer }
  }

  func during(_ work: @escaping @Sendable () async -> Void) {
    state.withLock { $0.during = work }
  }

  func bytes(of _: PhotoAddress) async throws -> Data {
    let during = state.withLock { state in
      state.asked += 1
      return state.during
    }
    await during?()
    return try state.withLock { $0.answer }.get()
  }
}

private func refusal(_ status: Int) throws -> APIFailure {
  let body = Data(#"{"code":"NOT_FOUND","status":\#(status),"title":"No"}"#.utf8)
  let failure = APIFailure(status: status, contentType: "application/problem+json", body: body)
  guard case .refused = failure else { throw failure }
  return failure
}

final class PhotoLoaderTests {
  private static let kit = PhotoAddress.kit(id: "K", photo: "P")
  private static let piece = PhotoAddress.piece(id: "C", size: .card, version: "1")

  private let place = FileManager.default.temporaryDirectory
    .appending(path: "photos-\(UUID().uuidString)", directoryHint: .isDirectory)
  private let clock = HandClock()
  private let source = ToldSource("first")

  deinit {
    try? FileManager.default.removeItem(at: place)
  }

  private func loader(in folder: URL? = nil) -> PhotoLoader {
    PhotoLoader(source: source, folder: folder ?? place, clock: clock)
  }

  private func files() -> [String] {
    (try? FileManager.default.contentsOfDirectory(atPath: place.path)) ?? []
  }

  @Test func `a kit's photo is asked for again after an hour`() async throws {
    let loader = loader()
    #expect(try await loader.photo(Self.kit) == Data("first".utf8))
    source.answer(.success(Data("second".utf8)))
    clock.move(by: 3599)
    #expect(try await loader.photo(Self.kit) == Data("first".utf8))
    #expect(source.asked == 1)
    clock.move(by: 1)
    #expect(try await loader.photo(Self.kit) == Data("second".utf8))
    #expect(source.asked == 2)
  }

  @Test func `a copy from the future is asked for again`() async throws {
    let loader = loader()
    _ = try await loader.photo(Self.kit)
    clock.move(by: -1)
    _ = try await loader.photo(Self.kit)
    #expect(source.asked == 2)
  }

  @Test func `a piece's photo is kept until its version changes`() async throws {
    _ = try await loader().photo(Self.piece)
    clock.move(by: 400 * 86400)
    _ = try await loader().photo(Self.piece)
    #expect(source.asked == 1)
    _ = try await loader().photo(.piece(id: "C", size: .card, version: "2"))
    #expect(source.asked == 2)
  }

  @Test func `a piece's photo with no version is never kept`() async throws {
    let address = PhotoAddress.piece(id: "C", size: .card, version: nil)
    _ = try await loader().photo(address)
    #expect(files().isEmpty)
    // A file that turned up all the same is not shown.
    try PhotoFolder(place: place).keep(Data(), for: Self.piece, at: clock.now())
    try FileManager.default.moveItem(
      at: place.appending(path: Self.piece.fileName), to: place.appending(path: address.fileName)
    )
    #expect(try await loader().photo(address) == Data("first".utf8))
  }

  @Test(arguments: [(403, PhotoFailure.unavailable), (404, .missing), (410, .missing)])
  func `a refusal drops the copy at once`(status: Int, shown: PhotoFailure) async throws {
    let loader = loader()
    for failure in try [refusal(status), .unreadable(status: status)] {
      source.answer(.success(Data("first".utf8)))
      _ = try await loader.photo(Self.kit, again: true)
      #expect(files().count == 1)
      source.answer(.failure(failure))
      await #expect(throws: shown) { try await loader.photo(Self.kit, again: true) }
      #expect(files().isEmpty)
    }
  }

  @Test(arguments: [APIFailure.unreachable, .unreadable(status: 502)])
  func `with no answer, only a current copy is shown`(failure: APIFailure) async throws {
    let loader = loader()
    _ = try await loader.photo(Self.kit)
    source.answer(.failure(failure))
    #expect(try await loader.photo(Self.kit, again: true) == Data("first".utf8))
    clock.move(by: 3600)
    await #expect(throws: PhotoFailure.unavailable) { try await loader.photo(Self.kit) }
  }

  @Test func `a cancelled load says so`() async {
    source.answer(.failure(CancellationError()))
    await #expect(throws: CancellationError.self) { try await loader().photo(Self.kit) }
  }

  @Test func `forgetting removes every copy`() async throws {
    let loader = loader()
    _ = try await loader.photo(Self.kit)
    _ = try await loader.photo(Self.piece)
    #expect(files().count == 2)
    try await loader.forgetAll()
    #expect(!FileManager.default.fileExists(atPath: place.path))
    try await loader.forgetAll()
    _ = try await loader.photo(Self.piece)
    #expect(source.asked == 3)
  }

  @Test func `a photo on its way when all is forgotten is not kept or shown`() async throws {
    let loader = loader()
    source.during { try? await loader.forgetAll() }
    await #expect(throws: CancellationError.self) { try await loader.photo(Self.kit) }
    #expect(files().isEmpty)
    source.answer(.failure(APIFailure.unreachable))
    await #expect(throws: CancellationError.self) { try await loader.photo(Self.kit) }
  }

  @Test func `a folder that cannot be removed says so`() async throws {
    _ = try await loader().photo(Self.kit)
    let parent = place.deletingLastPathComponent().appending(path: "locked-\(UUID().uuidString)")
    let inside = parent.appending(path: "photos")
    try FileManager.default.createDirectory(at: inside, withIntermediateDirectories: true)
    try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: parent.path)
    defer {
      try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: parent.path)
      try? FileManager.default.removeItem(at: parent)
    }
    await #expect(throws: CocoaError.self) { try await loader(in: inside).forgetAll() }
  }

  @Test func `a photo that cannot be kept is still shown`() async throws {
    try Data().write(to: place)
    #expect(try await loader().photo(Self.kit) == Data("first".utf8))
  }

  @Test func `the folder is left out of backups`() async throws {
    _ = try await loader().photo(Self.kit)
    let values = try place.resourceValues(forKeys: [.isExcludedFromBackupKey])
    #expect(values.isExcludedFromBackup == true)
  }

  @Test func `each address has its own file name, with none of its ids`() {
    let addresses: [PhotoAddress] = [
      Self.kit, Self.piece,
      .piece(id: "C", size: .full, version: "1"), .piece(id: "C", size: .card, version: nil),
      .kit(id: "../..", photo: "/etc")
    ]
    let names = addresses.map(\.fileName)
    #expect(Set(names).count == addresses.count)
    #expect(names.allSatisfy { $0.wholeMatch(of: /[0-9a-f]{64}/) != nil })
  }
}
