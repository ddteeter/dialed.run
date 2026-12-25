public import DialedDomain
public import DialedPlatform
public import Foundation
public import Observation

/// The example screen model (docs/ios/workplan/05-testing.md, section 3):
/// main-actor, observable, every dependency a protocol taken through `init`,
/// no SwiftUI type. Its view in FeatureUI/ShellFeatureUI binds it and calls intents.
@MainActor
@Observable
public final class PlaceholderModel {
  public let screen = ScreenID.placeholder
  public let title = CopyKey.shell(.placeholderTitle)
  /// When the screen first appeared, or nil until it has.
  public private(set) var firstShown: Date?

  private let clock: any Clock

  public init(clock: any Clock) {
    self.clock = clock
  }

  /// The view appeared. Only the first appearance is kept.
  public func appeared() {
    if firstShown == nil {
      firstShown = clock.now()
    }
  }
}
