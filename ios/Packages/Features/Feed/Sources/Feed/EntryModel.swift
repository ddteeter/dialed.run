public import DialedDomain
public import DialedMedia
public import Foundation
public import Observation
import DialedAPI

/// One shared run (iOS-2 item 9), read each time it is opened.
@MainActor
@Observable
public final class EntryModel {
  /// The photo open over the whole screen, by its place counted from 0.
  public struct OpenPhoto: Identifiable, Sendable {
    public let id: Int
  }

  public let screen = ScreenID.entry
  /// Nothing until it is read.
  public private(set) var shown: EntryPage?
  public private(set) var notice: CopyKey?
  /// Counts the reads that failed, so that each is said, even one like the
  /// last.
  public private(set) var failures = 0
  /// Counts the reads that worked. A photo that failed is asked for again after
  /// each.
  public private(set) var reads = 0
  /// The run is not there, or not for this runner.
  public private(set) var isGone = false
  /// The page of the website that is open over this screen.
  public var page: RunWebPage?
  public var openPhoto: OpenPhoto?

  private let turns = ReadTurns()
  private var mayHaveChanged = false
  private let id: String
  private let source: any EntrySource
  private let photos: PhotoLoader
  private let askGate: @MainActor () async -> Void

  /// `askGate` asks the app's root what is unfinished.
  public init(
    _ id: String, source: any EntrySource, photos: PhotoLoader,
    askGate: @escaping @MainActor () async -> Void
  ) {
    self.id = id
    self.source = source
    self.photos = photos
    self.askGate = askGate
  }

  public var isLoading: Bool {
    turns.isReading
  }

  public func load() async {
    await turns.read(read)
  }

  /// False when it was called off.
  private func read() async -> Bool {
    do {
      let units = try await source.units()
      shown = try await EntryPage(source.entry(id), in: units)
      notice = nil
      reads += 1
    } catch {
      if case let .refused(problem) = error as? APIFailure, problem.code == .notFound {
        isGone = true
        return true
      }
      guard let failure = ReadFailure(error) else { return false }
      notice = failure.cause
      failures += 1
      if failure.isUnfinished {
        await askGate()
      }
    }
    return true
  }

  /// A page of the website closed. The run is read again when the runner could
  /// have changed it there, which a shop's page can't do.
  public func pageClosed() async {
    guard mayHaveChanged else { return }
    mayHaveChanged = false
    await load()
  }

  public func judge() {
    open(.verdict(id: id))
  }

  /// The last row.
  public func open(_ action: RunAction) {
    open(action.page(of: id))
  }

  private func open(_ ours: RunWebPage) {
    mayHaveChanged = true
    page = ours
  }

  public func openShop(_ shop: ShopSite) {
    page = .shop(shop.link)
  }

  public func open(photo place: Int) {
    openPhoto = OpenPhoto(id: place)
  }

  public func photo(_ address: PhotoAddress) async throws -> Data {
    try await photos.photo(address)
  }
}
