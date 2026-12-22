import DialedAdapters
import DialedPlatform
import Foundation
import Testing

/// The device's Keychain does what the protocol says (PLAT-13). Hosted, since
/// only an app with its entitlements has one.
struct SystemKeychainTests {
  @Test func `an item is written, replaced, read back and removed`() throws {
    let keychain = SystemKeychain()
    try keychain.remove(.session)
    #expect(try keychain.read(.session) == nil)
    try keychain.write(Data("first".utf8), to: .session)
    try keychain.write(Data("second".utf8), to: .session)
    #expect(try keychain.read(.session) == Data("second".utf8))
    try keychain.remove(.session)
    #expect(try keychain.read(.session) == nil)
  }
}
