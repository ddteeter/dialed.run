public import DialedClosetStore
public import DialedDomain
public import DialedMedia
public import DialedPlatform
public import Foundation
public import Observation
import DialedAPI

/// The closet's grid (iOS-2 items 2 and 15). It shows the copy on the phone at
/// once, then what the server says.
@MainActor
@Observable
public final class ClosetModel {
  public enum Content: Equatable, Sendable {
    /// Nothing is known yet.
    case loading
    /// Nothing could be read, and there is no copy.
    case nothing
    case empty
    case pieces([ClosetTile])
  }

  /// Why the server's answer is missing, and how old what is shown is.
  public struct Notice: Equatable, Sendable {
    public let cause: CopyKey
    public let age: String?
  }

  public let screen = ScreenID.closet
  public private(set) var notice: Notice?
  /// Counts the reads that failed, so that each is said, even one like the
  /// last.
  public private(set) var failures = 0
  /// Counts the reads that did not, so that photos are asked for again.
  public private(set) var reads = 0
  public private(set) var isLoading = false
  /// The page of the website that is open over this screen.
  public var page: WebPage?

  private var copy: SavedCloset?
  /// Whether something may have changed since the read on its way left.
  private var isOutdated = false
  private let store: any ClosetStore
  private let photos: PhotoLoader
  private let clock: any Clock
  private let zone: TimeZone
  private let askGate: @MainActor () async -> Void

  /// `askGate` asks the app's root what is unfinished, for a refusal that
  /// says something is.
  public init(
    store: any ClosetStore, photos: PhotoLoader, clock: any Clock, zone: TimeZone,
    askGate: @escaping @MainActor () async -> Void
  ) {
    self.store = store
    self.photos = photos
    self.clock = clock
    self.zone = zone
    self.askGate = askGate
  }

  public var content: Content {
    guard let copy else { return notice == nil ? .loading : .nothing }
    // A closet of retired pieces alone is not an empty one.
    if copy.pieces.isEmpty {
      return .empty
    }
    let worn = ClosetOrder.sorted(copy.pieces.filter { !$0.isRetired })
    return .pieces(worn.map { ClosetTile($0, in: copy.units) })
  }

  /// The count is the title, said with the screen's name.
  public var title: Forms {
    let name = CopyKey.closet(.title).text
    switch content {
    case .loading, .nothing: return Forms(name)
    case .empty: return named(CopyKey.closet(.empty).text, isBracketed: true)
    case let .pieces(tiles): return named(CopyKey.pieces(tiles.count))
    }
  }

  /// The screen appeared, or Try again was pressed. A read on its way will do.
  public func load() async {
    if isLoading {
      return
    }
    isLoading = true
    defer { isLoading = false }
    if copy == nil {
      copy = await store.saved()
    }
    repeat {
      isOutdated = false
      await read()
    } while isOutdated
  }

  /// The app came back to the front, or a page of the website closed, so the
  /// closet may have changed. A read on its way may have missed it, and is
  /// followed by another.
  public func refresh() async {
    isOutdated = isLoading
    await load()
  }

  private func read() async {
    do {
      copy = try await store.read()
      notice = nil
      reads += 1
    } catch is CancellationError {
      // The screen went away, or the runner did.
    } catch {
      if isOutdated {
        return
      }
      notice = Notice(cause: cause(of: error), age: copy.map(age))
      failures += 1
      if isUnfinished(error) {
        await askGate()
      }
    }
  }

  public func addPiece() {
    page = .addPiece
  }

  public func photo(_ address: PhotoAddress) async throws -> Data {
    try await photos.photo(address)
  }

  private func named(_ words: String, isBracketed: Bool = false) -> Forms {
    Forms(shown: isBracketed ? "[\(words)]" : words, said: "\(CopyKey.closet(.title).text), \(words)")
  }

  private func age(of copy: SavedCloset) -> String {
    CopyKey.savedCopy(from: day(copy.readAt), today: day(clock.now()))
  }

  private func day(_ time: Date) -> RunDay {
    RunDay(startedAt: time, observedZone: nil, runnerZone: zone.identifier)
  }

  private func cause(of error: any Error) -> CopyKey {
    .closet(error as? APIFailure == .unreachable ? .connectionDropped : .ourEndFailed)
  }

  private func isUnfinished(_ error: any Error) -> Bool {
    guard case let .refused(problem) = error as? APIFailure else { return false }
    return problem.code == .termsNotAccepted || problem.code == .accountLeaving
  }
}
