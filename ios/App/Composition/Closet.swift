import Closet
import DialedAPI
import DialedClosetStore
import DialedMedia
import Foundation
import Gates

extension DialedClient: ClosetSource {}

extension DialedClient: PhotoSource {
  public func bytes(of address: PhotoAddress) async throws -> Data {
    switch address {
    case let .piece(id, size, version):
      try await closetPhoto(of: id, PhotoSize(rawValue: size.rawValue) ?? .card, version: version)
    // No screen shows a kit's photo yet, and the client cannot ask for one.
    case .kit: throw APIFailure.unreadable(status: 404)
    }
  }
}

extension CompositionRoot {
  func closetModel(root: RootModel) -> ClosetModel {
    ClosetModel(store: closet, photos: photos, clock: clock, zone: .current) {
      await root.askAgain()
    }
  }
}
