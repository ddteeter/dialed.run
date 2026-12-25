import DialedClosetStore
import DialedDomain
import Foundation

/// A `ClosetStore` in memory. It answers as it was last told, and keeps each
/// answer as its copy.
actor FakeClosetStore: ClosetStore {
  private(set) var reads = 0
  private let units: Units
  private let readAt: Date
  private var answer: Result<[ClosetPiece], any Error> = .success([])
  private var copy: SavedCloset?
  private var during: (@Sendable () async -> Void)?

  /// `readAt` is the time every answer is given.
  init(units: Units, readAt: Date) {
    self.units = units
    self.readAt = readAt
  }

  func answer(_ pieces: [ClosetPiece]) {
    answer = .success(pieces)
  }

  func fail(with error: any Error) {
    answer = .failure(error)
  }

  /// Does `work` in the middle of each read from now on.
  func during(_ work: @escaping @Sendable () async -> Void) {
    during = work
  }

  func saved() -> SavedCloset? {
    copy
  }

  func read() async throws -> SavedCloset {
    reads += 1
    await during?()
    let read = try SavedCloset(pieces: answer.get(), units: units, readAt: readAt)
    copy = read
    return read
  }

  func forgetAll() {
    copy = nil
  }
}
