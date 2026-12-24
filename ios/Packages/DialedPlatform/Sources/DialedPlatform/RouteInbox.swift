public import DialedDomain
public import Observation

/// Holds the place a tap asked for until a screen can go there. On a cold
/// start the tap arrives before there is any screen.
@MainActor
@Observable
public final class RouteInbox {
  /// The latest place asked for that no screen has taken.
  public private(set) var waiting: DeepLinkRoute?

  public init() {}

  public func open(_ route: DeepLinkRoute) {
    waiting = route
  }

  /// Hands the place over, once.
  public func take() -> DeepLinkRoute? {
    defer { waiting = nil }
    return waiting
  }
}
