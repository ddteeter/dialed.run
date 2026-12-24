public import DialedPlatform
public import Foundation
import Synchronization

/// A Keychain that lasts as long as it is held, for tests and debug builds.
public final class MemoryKeychain: KeychainStore {
  private struct Contents {
    var values: [KeychainItem: Data] = [:]
    var failure: KeychainError?
  }

  private let contents = Mutex(Contents())

  public init() {}

  /// Makes every call fail, as a locked phone does; `nil` unlocks it.
  public func fail(with failure: KeychainError?) {
    contents.withLock { $0.failure = failure }
  }

  public func read(_ item: KeychainItem) throws -> Data? {
    try opened { $0[item] }
  }

  public func write(_ value: Data, to item: KeychainItem) throws {
    try opened { $0[item] = value }
  }

  public func remove(_ item: KeychainItem) throws {
    try opened { $0[item] = nil }
  }

  private func opened<Value: Sendable>(_ use: (inout [KeychainItem: Data]) -> Value) throws -> Value {
    try contents.withLock { contents in
      if let failure = contents.failure {
        throw failure
      }
      return use(&contents.values)
    }
  }
}
