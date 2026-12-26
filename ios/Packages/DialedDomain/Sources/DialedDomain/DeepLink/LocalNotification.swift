public import Foundation

/// A notification the app posts itself. It names nothing about the run
/// (round iOS-1, item 9).
public struct LocalNotification: Equatable, Sendable {
  /// Posting a second with the same id replaces the first.
  public let id: String
  public let title: CopyKey
  public let body: CopyKey
  /// What `DeepLinkRoute` reads back when it is tapped.
  public let payload: [String: String]

  /// Asks what the runner wore. One for each workout.
  public static func finishedRun(_ workout: UUID) -> LocalNotification {
    LocalNotification(
      id: workout.uuidString, title: .runs(.finishedTitle), body: .runs(.finishedBody),
      payload: DeepLinkRoute.payload(finishedRun: workout)
    )
  }
}
