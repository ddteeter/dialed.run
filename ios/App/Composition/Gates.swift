import DialedAPI
import Gates

extension DialedClient: GateService {}

extension CompositionRoot {
  func rootModel() -> RootModel {
    RootModel(sessions: sessions, service: services, memory: gateMemory) { [closet, photos] in
      // What cannot be removed now is removed at the next start, where nobody
      // is signed in either.
      try? await closet.forgetAll()
      try? await photos.forgetAll()
    }
  }
}
