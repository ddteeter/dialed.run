public import DialedDomain
public import Foundation

/// A finished run the runner has not finished logging, as every screen that
/// shows one shares it.
public struct LoggableRun: Equatable, Identifiable, Sendable {
  /// Where it opens.
  public enum Step: Sendable {
    case kit
    case verdict
  }

  /// Its workout in Apple Health.
  public let id: UUID
  public let interval: RunInterval
  /// Nothing until the runner types it, when Health had none. It cannot be
  /// sent without one.
  public var distance: Distance?
  /// The run's id on the server, once it was sent.
  public var serverID: RunID?
  /// Its kit's id on the server, once one is attached.
  public var kitID: String?
  /// Whether the Feed's line may still name it (iOS-1 item 10g).
  public let isRecent: Bool

  public init(
    id: UUID, interval: RunInterval, distance: Distance?, serverID: RunID? = nil,
    kitID: String? = nil, isRecent: Bool = true
  ) {
    self.id = id
    self.interval = interval
    self.distance = distance
    self.serverID = serverID
    self.kitID = kitID
    self.isRecent = isRecent
  }

  public var step: Step {
    kitID == nil ? .kit : .verdict
  }
}
