#if DEBUG
  public import Foundation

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
        stubScenario: environment["DIALED_STUB_SCENARIO"],
        specimen: environment["DIALED_SPECIMEN"].flatMap(Specimen.init),
        isMotionReduced: arguments.contains("-reduceMotion"),
        testSession: environment["DIALED_TEST_SESSION"]
      )
    }
  }

  public struct DebugSettings: Equatable, Sendable {
    public let apiBaseURL: URL?
    public let stubScenario: String?
    /// The specimen to show in place of the app.
    public let specimen: Specimen?
    /// Whether the app moves as if Reduce Motion is on.
    public let isMotionReduced: Bool
    /// A bearer token a journey starts signed in with. It is held in memory
    /// and never reaches the Keychain.
    public let testSession: String?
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
  public import Foundation

  public enum DialedDebugHooks {
    public static func configure(_: [String: String]) -> DebugSettings {
      DebugSettings()
    }
  }

  public struct DebugSettings: Equatable, Sendable {
    public let apiBaseURL: URL? = nil
    public let stubScenario: String? = nil
    public let testSession: String? = nil
  }
#endif
