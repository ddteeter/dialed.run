import DialedPlatform
import DialedTestSupport
import Foundation
import Testing

struct MemoryKeychainTests {
  private let keychain = MemoryKeychain()
  private let value = Data("value".utf8)

  @Test func `it holds what was written until it is removed`() throws {
    #expect(try keychain.read(.session) == nil)
    try keychain.write(value, to: .session)
    #expect(try keychain.read(.session) == value)
    try keychain.remove(.session)
    #expect(try keychain.read(.session) == nil)
  }

  @Test func `locked, it refuses, and keeps what it held`() throws {
    let locked = KeychainError(status: -25308)
    try keychain.write(value, to: .session)
    keychain.fail(with: locked)
    #expect(throws: locked) { try keychain.read(.session) }
    #expect(throws: locked) { try keychain.write(Data(), to: .session) }
    #expect(throws: locked) { try keychain.remove(.session) }
    keychain.fail(with: nil)
    #expect(try keychain.read(.session) == value)
  }
}
