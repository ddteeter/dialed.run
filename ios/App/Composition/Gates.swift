import DialedClosetStore
import DialedMedia
import DialedPlatform
import Gates

extension CompositionRoot {
  func rootModel() -> RootModel {
    RootModel(sessions: sessions, service: services, memory: gateMemory) { [closet, photos, websiteData] in
      // What cannot be removed now is removed at the next start, where nobody
      // is signed in either.
      try? await closet.forgetAll()
      try? await photos.forgetAll()
      await websiteData.clear()
    }
  }
}
