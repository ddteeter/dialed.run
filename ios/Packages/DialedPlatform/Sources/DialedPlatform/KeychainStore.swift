public import Foundation

/// The device's store for small secrets. Reading throws when the store cannot
/// be opened now, as before the phone is first unlocked after a restart; that
/// is not the same as holding nothing.
public protocol KeychainStore: Sendable {
  func read(_ item: KeychainItem) throws -> Data?
  /// Replaces what was there.
  func write(_ value: Data, to item: KeychainItem) throws
  func remove(_ item: KeychainItem) throws
}

/// What the app keeps there. The raw value names it on the device, so it
/// never changes.
public enum KeychainItem: String, CaseIterable, Sendable {
  case session
}

/// The store refused, with the system's own number for why.
public struct KeychainError: Error, Equatable {
  public let status: Int32

  public init(status: Int32) {
    self.status = status
  }
}
