public import DialedPlatform
public import Foundation
import Security

/// The device's Keychain, behind `KeychainStore`. An item is readable from the
/// first unlock after a restart, so a run that ends while the phone is locked
/// can still be sent. It goes to the app's one access group, which the
/// entitlements name.
public struct SystemKeychain: KeychainStore {
  private let service = "run.dialed.app"

  public init() {}

  public func read(_ item: KeychainItem) throws -> Data? {
    var found: CFTypeRef?
    let query = query(for: item, adding: [kSecReturnData: true])
    let status = unsafe SecItemCopyMatching(query, &found)
    if status == errSecItemNotFound {
      return nil
    }
    try check(status)
    return found as? Data
  }

  public func write(_ value: Data, to item: KeychainItem) throws {
    let new: [CFString: Any] = [
      kSecValueData: value,
      kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlock
    ]
    let status = SecItemUpdate(query(for: item), new as CFDictionary)
    if status == errSecItemNotFound {
      try check(SecItemAdd(query(for: item, adding: new), nil))
    } else {
      try check(status)
    }
  }

  public func remove(_ item: KeychainItem) throws {
    let status = SecItemDelete(query(for: item))
    if status == errSecItemNotFound {
      return
    }
    try check(status)
  }

  private func query(for item: KeychainItem, adding more: [CFString: Any] = [:]) -> CFDictionary {
    let item: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: service,
      kSecAttrAccount: item.rawValue
    ]
    return item.merging(more) { _, new in new } as CFDictionary
  }

  private func check(_ status: OSStatus) throws {
    if status == errSecSuccess {
      return
    }
    throw KeychainError(status: status)
  }
}
