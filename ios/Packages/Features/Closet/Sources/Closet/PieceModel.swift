public import DialedDomain
public import DialedMedia
public import Foundation
public import Observation
import DialedAPI

/// Where one piece is read from.
public protocol PieceSource: Sendable {
  /// Throws an `APIFailure`, or a `CancellationError`.
  func piece(_ id: String) async throws -> PieceDetail
}

/// One piece (iOS-2 item 3). It opens on what the closet already knows of it,
/// which is all there is with no connection, then shows what the server says.
@MainActor
@Observable
public final class PieceModel {
  public enum Content: Equatable, Sendable {
    case piece(PiecePage)
    /// It is not in the closet, or not any more.
    case gone
  }

  public let screen = ScreenID.pieceDetail
  public private(set) var content: Content
  /// The rest of the page has not come yet.
  public private(set) var isPartial = true
  /// Why it has not, or why what is shown may be old.
  public private(set) var cause: CopyKey?
  /// Counts the reads that failed, so that each is said, even one like the
  /// last.
  public private(set) var failures = 0
  /// Counts the reads that did not, so that its photo is asked for again.
  public private(set) var reads = 0
  /// It was deleted from here, so there is nothing to stay for.
  public private(set) var isDone = false
  /// The page of the website that is open over this screen.
  public var page: PieceWebPage?

  public private(set) var isLoading = false
  /// Whether something may have changed since the read on its way left.
  private var isOutdated = false
  /// Whether the runner has been on the website from here, where a piece can be
  /// deleted.
  private var wasOnWebsite = false
  public let id: String
  private let units: Units
  private let source: any PieceSource
  private let photos: PhotoLoader
  private let zone: TimeZone
  private let askGate: @MainActor () async -> Void

  /// `piece` is the closet's own copy. `askGate` asks the app's root what is
  /// unfinished, for a refusal that says something is.
  public init(
    _ piece: ClosetPiece, in units: Units, source: any PieceSource, photos: PhotoLoader,
    zone: TimeZone, askGate: @escaping @MainActor () async -> Void
  ) {
    id = piece.id
    content = .piece(PiecePage(PieceDetail(knowing: piece), in: units, zone: zone))
    self.units = units
    self.source = source
    self.photos = photos
    self.zone = zone
    self.askGate = askGate
  }

  /// The screen appeared, or Try again was pressed.
  public func load() async {
    if isLoading {
      return
    }
    isLoading = true
    defer { isLoading = false }
    repeat {
      isOutdated = false
      await read()
    } while isOutdated
  }

  /// What the runner did on the website may have changed the piece, or deleted
  /// it. A read on its way may have missed that, and is followed by another.
  public func pageClosed() async {
    wasOnWebsite = true
    isOutdated = isLoading
    await load()
  }

  /// Its photo was changed here. A read on its way may have missed that too.
  public func photoChanged() async {
    isOutdated = isLoading
    await load()
  }

  private func read() async {
    do {
      content = try await .piece(PiecePage(source.piece(id), in: units, zone: zone))
      isPartial = false
      cause = nil
      reads += 1
    } catch is CancellationError {
      // The screen went away, or the runner did.
    } catch where error.isNotFound {
      content = .gone
      isPartial = false
      cause = nil
      isDone = wasOnWebsite
    } catch {
      if isOutdated {
        return
      }
      cause = error.closetCause
      failures += 1
      if error.isUnfinished {
        await askGate()
      }
    }
  }

  public func photo(_ address: PhotoAddress) async throws -> Data {
    try await photos.photo(address)
  }
}
