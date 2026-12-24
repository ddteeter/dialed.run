import DialedAdapters
import DialedAPI
import DialedClosetStore
import DialedDebugHooks
import DialedMedia
import DialedPlatform
import Foundation

/// Builds the real dependencies once. The models screens bind to are made in
/// `Composition/`, in one file per feature. It calls
/// `DialedDebugHooks.configure(_:)` once, unconditionally: in Release that
/// reads nothing (docs/ios/workplan/05-testing.md, section 4).
struct CompositionRoot {
  let debug: DebugSettings
  let clock = SystemClock()
  /// The website, whose pages the app opens and whose API it calls.
  let website: URL
  let sessions: SessionStore
  let services: any AppServices
  let closet: any ClosetStore
  let photos: PhotoLoader
  /// Where the last answer about what is unfinished is kept.
  let gateMemory: URL

  init(environment: [String: String]) {
    debug = DialedDebugHooks.configure(environment)
    website = debug.apiBaseURL ?? Self.production
    sessions = SessionStore(keychain: debug.keychain() ?? SystemKeychain())
    services = debug.services(sessions)
      ?? LiveServices(client: DialedClient(server: website, sessions: sessions))
    let folder = debug.folder()
    let kept = folder ?? URL.applicationSupportDirectory.appending(path: "Runner")
    closet = PhoneClosetStore(source: services, file: kept.appending(path: "closet"), clock: clock)
    gateMemory = kept.appending(path: "gate")
    photos = PhotoLoader(
      source: services, folder: (folder ?? .cachesDirectory).appending(path: "Photos"),
      clock: clock
    )
  }

  private static let production = URL(string: "https://dialed.run") ?? URL(filePath: "/")
}
