public import DialedClosetStore
public import DialedDomain
public import DialedMedia
public import DialedPlatform
public import Foundation
public import Observation

/// The closet's grid (iOS-2 items 2 and 15). It shows the copy on the phone at
/// once, then what the server says.
@MainActor
@Observable
public final class ClosetModel {
  public enum Content: Equatable, Sendable {
    /// Nothing is known, and a read is on its way or about to be.
    case loading
    /// Nothing could be read, and there is no copy.
    case nothing
    case empty
    case pieces(ClosetShelf)
  }

  /// Why the server's answer is missing, and how old what is shown is.
  public struct Notice: Equatable, Sendable {
    public let cause: CopyKey
    public let age: String?
  }

  /// A piece that was opened, and the units it is read in.
  public struct Opened: Hashable, Sendable {
    public let piece: ClosetPiece
    public let units: Units

    public static func == (one: Self, other: Self) -> Bool {
      one.piece.id == other.piece.id
    }

    public func hash(into hasher: inout Hasher) {
      hasher.combine(piece.id)
    }
  }

  /// The closet as it was when Add a piece was pressed.
  public struct Adding: Equatable, Identifiable, Sendable {
    public let pieces: [ClosetPiece]
    public let units: Units

    public var id: ScreenID {
      .addByLink
    }
  }

  public let screen = ScreenID.closet
  public private(set) var notice: Notice?
  /// Counts the reads that failed, so that each is said, even one like the
  /// last.
  public private(set) var failures = 0
  /// Counts the reads that did not, so that photos are asked for again.
  public private(set) var reads = 0
  public private(set) var isLoading = false
  /// What the list is narrowed to, and its order.
  public var filter = ClosetFilter()
  public var sort = ClosetSort.group
  /// The page of the website that is open over the list.
  public var page: PieceWebPage?
  /// The piece whose page is open.
  public var opened: Opened?
  /// What a piece is being added beside, over this screen.
  public var adding: Adding?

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
    guard let copy else { return notice == nil || isLoading ? .loading : .nothing }
    // A closet of retired pieces alone is not an empty one.
    if copy.pieces.isEmpty {
      return .empty
    }
    return .pieces(ClosetShelf(copy.pieces, filter, sort, in: copy.units))
  }

  /// The count is the title, said with the screen's name.
  public var title: Forms {
    let name = CopyKey.closet(.title).text
    switch content {
    case .loading, .nothing: return Forms(name)
    case .empty:
      let words = CopyKey.closet(.empty).text
      return Forms(shown: "[\(words)]", said: "\(name), \(words)")
    case let .pieces(shelf): return Forms(
        shown: shelf.title.shown, said: Forms(joining: [Forms(name), shelf.title]).said
      )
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

  /// The photo of a piece that was added here has gone up. Closing Add a piece
  /// reads the closet, so only one that lands later is still missing.
  public func photoLanded() async {
    if adding == nil {
      await refresh()
    }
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
      notice = Notice(cause: error.closetCause, age: copy.map(age))
      failures += 1
      if error.isUnfinished {
        await askGate()
      }
    }
  }

  /// An end of Works at was moved, to whole degrees in the runner's unit.
  public func ask(for degrees: ClosedRange<Int>) {
    guard let copy, case let .pieces(shelf) = content, let span = shelf.span else { return }
    filter.ask(for: degrees, of: span, in: copy.units.temperature)
  }

  /// Add a piece was pressed. It is offered only once the closet is known.
  public func add() {
    adding = copy.map { Adding(pieces: $0.pieces, units: $0.units) }
  }

  /// A tile was pressed.
  public func open(_ id: String) {
    guard let copy, let piece = copy.pieces.first(where: { $0.id == id }) else { return }
    opened = Opened(piece: piece, units: copy.units)
  }

  public func photo(_ address: PhotoAddress) async throws -> Data {
    try await photos.photo(address)
  }

  private func age(of copy: SavedCloset) -> String {
    CopyKey.savedCopy(from: day(copy.readAt), today: day(clock.now()))
  }

  private func day(_ time: Date) -> RunDay {
    RunDay(startedAt: time, observedZone: nil, runnerZone: zone.identifier)
  }
}
