public import DialedPlatform
public import Foundation
import DialedDomain

/// The app's `ClosetStore`: its copy is a file.
public actor PhoneClosetStore: ClosetStore {
  private let source: any ClosetSource
  private let file: URL
  private let clock: any Clock
  /// Counts the times everything was forgotten, so an answer asked for before
  /// one is never kept or shown after it.
  private var era = 0

  /// `file` is where the copy is kept.
  public init(source: any ClosetSource, file: URL, clock: any Clock) {
    self.source = source
    self.file = file
    self.clock = clock
  }

  /// A copy an older build kept, which this one cannot read, is none.
  public func saved() -> SavedCloset? {
    (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(SavedCloset.self, from: $0) }
  }

  public func read() async throws -> SavedCloset {
    let asked = era
    async let units = units()
    let pieces = try await source.closet()
    let copy = try await SavedCloset(pieces: pieces, units: units, readAt: clock.now())
    if asked != era {
      throw CancellationError()
    }
    // A full phone shows the answer and keeps none.
    try? keep(copy)
    return copy
  }

  public func forgetAll() throws {
    era += 1
    do {
      try FileManager.default.removeItem(at: file)
    } catch CocoaError.fileNoSuchFile {}
  }

  /// The units last read will do when only they cannot be read. With none, a
  /// range would be drawn in degrees that may not be the runner's.
  private func units() async throws -> Units {
    do {
      return try await source.units()
    } catch {
      guard let saved = saved()?.units else { throw error }
      return saved
    }
  }

  /// Left out of the phone's backups: the server has the closet.
  private func keep(_ copy: SavedCloset) throws {
    try FileManager.default.createDirectory(
      at: file.deletingLastPathComponent(), withIntermediateDirectories: true
    )
    try JSONEncoder().encode(copy).write(to: file, options: .atomic)
    var kept = file
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try kept.setResourceValues(values)
  }
}
