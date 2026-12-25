#if DEBUG
  public import Auth
  public import DialedClosetStore
  public import DialedMedia
  public import DialedPlatform
  public import Foundation
  public import Gates
  import DialedTestSupport

  /// Everything the app's screens ask of the server. The API client is it, and
  /// a screen test's stub.
  public typealias AppServices = ClosetSource & GateService & PhotoSource & SignInService

  /// What a test run asked of a Debug build through its launch environment
  /// and arguments (docs/ios/workplan/05-testing.md, section 4).
  /// `CompositionRoot` calls it once, unconditionally; in Release it reads
  /// nothing.
  public enum DialedDebugHooks {
    public static func configure(
      _ environment: [String: String],
      arguments: [String] = ProcessInfo.processInfo.arguments
    ) -> DebugSettings {
      DebugSettings(
        apiBaseURL: environment["API_BASE_URL"].flatMap { URL(string: $0) },
        stubScenario: environment["DIALED_STUB_SCENARIO"].flatMap(StubScenario.init),
        defect: environment["DIALED_STUB_SCENARIO"].flatMap(A11yDefect.init(scenario:)),
        specimen: environment["DIALED_SPECIMEN"].flatMap(Specimen.init),
        isMotionReduced: arguments.contains("-reduceMotion"),
        testSession: environment["DIALED_TEST_SESSION"]
      )
    }
  }

  public struct DebugSettings: Equatable, Sendable {
    public let apiBaseURL: URL?
    public let stubScenario: StubScenario?
    /// The harness's own screen to show in place of the app, and its defect.
    public let defect: A11yDefect?
    /// The specimen to show in place of the app.
    public let specimen: Specimen?
    /// Whether the app moves as if Reduce Motion is on.
    public let isMotionReduced: Bool
    /// A bearer token a journey starts signed in with. It is held in memory
    /// and never reaches the Keychain.
    public let testSession: String?

    /// A Keychain that ends with the app, for a run that must leave nothing on
    /// the phone. None in an ordinary run.
    public func keychain() -> (any KeychainStore)? {
      guard stubScenario != nil || testSession != nil else { return nil }
      let keychain = MemoryKeychain()
      if let session = testSession ?? (stubScenario?.startsSignedIn == true ? "stub" : nil) {
        try? keychain.write(Data(session.utf8), to: .session)
      }
      return keychain
    }

    /// A new folder for what such a run keeps, holding what its scenario says
    /// an earlier start left there.
    public func folder() -> URL? {
      guard stubScenario != nil || testSession != nil else { return nil }
      let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
      if let saved = stubScenario?.saved {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? JSONEncoder().encode(saved).write(to: folder.appending(path: "closet"))
      }
      return folder
    }

    /// The browser sheet's data, when a scenario plays it.
    public func websiteData() -> (any WebsiteData)? {
      switch stubScenario {
      case .websiteOpensLate: SlowlyCleared(time: .seconds(12))
      case .websiteStaysShut: SlowlyCleared(time: .seconds(3600))
      default: nil
      }
    }

    /// The server's part, when a scenario plays it.
    public func services(_ sessions: SessionStore) -> (any AppServices)? {
      stubScenario.map { StubServices(scenario: $0, sessions: sessions) }
    }
  }

  /// A clearing that takes as long as it is told to.
  private struct SlowlyCleared: WebsiteData {
    let time: Duration

    func clear() async {
      try? await Task.sleep(for: time)
    }
  }

  /// A screen that shows every value of one design contract.
  public enum Specimen: String, Sendable {
    case color
    case form
    case icon
    case motion
    case photos
    case primitives
    case sheets
    case shell
    case type
  }
#else
  public import Auth
  public import DialedClosetStore
  public import DialedMedia
  public import DialedPlatform
  public import Foundation
  public import Gates

  /// Everything the app's screens ask of the server. The API client is it, and
  /// a screen test's stub.
  public typealias AppServices = ClosetSource & GateService & PhotoSource & SignInService

  public enum DialedDebugHooks {
    public static func configure(_: [String: String]) -> DebugSettings {
      DebugSettings()
    }
  }

  public struct DebugSettings: Equatable, Sendable {
    public let apiBaseURL: URL? = nil

    public func keychain() -> (any KeychainStore)? {
      nil
    }

    public func folder() -> URL? {
      nil
    }

    public func websiteData() -> (any WebsiteData)? {
      nil
    }

    public func services(_: SessionStore) -> (any AppServices)? {
      nil
    }
  }
#endif
