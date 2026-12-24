public import DialedDesignCore
public import DialedDomain
public import Observation

/// The signed-in app: which tab is shown, and the page of the website open
/// over it.
@MainActor
@Observable
public final class HomeModel {
  /// The closet comes first until the Feed has a screen (#1975).
  public var tab = AppTab.closet
  public var page: WebPage?
  public private(set) var signingOut = ControlModel()

  private let refresh: @MainActor () async -> Void
  private let leave: @MainActor () async throws -> Void

  /// `refresh` asks the server again what it says about the account, which a
  /// page of the website may have changed. `signOut` signs out on this phone, and
  /// throws where the runner is still signed in.
  public init(
    refresh: @escaping @MainActor () async -> Void,
    signOut: @escaping @MainActor () async throws -> Void
  ) {
    self.refresh = refresh
    leave = signOut
  }

  /// The website logs a run until the app does (#1972, #2005).
  public func logRun() {
    page = .logRun
  }

  public func open(_ row: WebsiteRow) {
    page = row.page
  }

  /// A tab that has no screen in the app yet.
  public func open(_ tab: UnbuiltTab) {
    page = tab.page
  }

  public func pageClosed() async {
    await refresh()
  }

  public func signOut() async {
    guard signingOut.begin() else { return }
    do {
      try await leave()
      signingOut.finish()
    } catch {
      signingOut.fail(because: CopyKey.auth(.ourEndFailed).text)
    }
  }
}

/// A tab the website stands in for, until the app has its screen. Each goes
/// away with the screen that replaces it.
public enum UnbuiltTab: CaseIterable, Sendable {
  /// #1975.
  case feed
  /// #1976.
  case call

  public var name: CopyKey {
    switch self {
    case .feed: AppTab.feed.name
    case .call: AppTab.call.name
    }
  }

  var page: WebPage {
    switch self {
    case .feed: .feed
    case .call: .call
    }
  }
}
