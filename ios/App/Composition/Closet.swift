import Closet
import DialedClosetStore
import DialedMedia
import Foundation
import Gates

extension CompositionRoot {
  func closetModel(root: RootModel) -> ClosetModel {
    ClosetModel(store: closet, photos: photos, clock: clock, zone: .current) {
      await root.askAgain()
    }
  }
}
