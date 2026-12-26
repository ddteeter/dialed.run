import DialedClosetStore
import DialedDesignCore
import DialedMedia
import DialedPlatform
import DialedRunStore
import Gates

extension CompositionRoot {
  func rootModel() -> RootModel {
    RootModel(
      sessions: sessions, service: services, memory: gateMemory, runs: runs, version: version
    ) { [closet, photos, websiteDoor] in
      await websiteDoor.forget()
      // What cannot be removed now is removed at the next start, where nobody
      // is signed in either.
      try? await closet.forgetAll()
      try? await photos.forgetAll()
    }
  }
}

/// Stands in for the run store until the app notices runs (#1972): there are
/// none on the phone yet to hide or forget.
struct NoRunsYet: RunOwnership {
  func signedIn(as _: String) async throws {}
  func hide() async throws {}
  func forgetAll() async throws {}
}
