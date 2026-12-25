import DialedAPI
import DialedDebugHooks
import DialedDomain
import DialedMedia
import Foundation

/// The server's part, over the real API: what each screen asks for, as one
/// call of the client.
struct LiveServices: AppServices {
  let client: DialedClient

  func signIn(email: String, password: String) async throws -> Account {
    try await client.signIn(email: email, password: password)
  }

  func signOut() async throws {
    try await client.signOut()
  }

  func accountGate() async throws -> AccountGate {
    try await client.accountGate()
  }

  func needsOnboarding() async throws -> Bool {
    try await client.needsOnboarding()
  }

  func oldestVersion() async throws -> String? {
    try await client.oldestVersion()
  }

  func runner() async throws -> String {
    try await client.account().id
  }

  func closet() async throws -> [ClosetPiece] {
    try await client.closet()
  }

  func units() async throws -> Units {
    try await client.units()
  }

  func bytes(of address: PhotoAddress) async throws -> Data {
    switch address {
    case let .piece(id, size, version):
      try await client.closetPhoto(
        of: id, PhotoSize(rawValue: size.rawValue) ?? .card, version: version
      )
    // No screen shows a kit's photo yet, and the client cannot ask for one.
    case .kit: throw APIFailure.unreadable(status: 404)
    }
  }
}
