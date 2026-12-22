#if DEBUG
  public import Foundation

  /// What a test run asked of a Debug build through its launch environment
  /// (docs/ios/workplan/05-testing.md, section 4). `CompositionRoot` calls
  /// `configure(_:)` once, unconditionally; in Release it reads nothing.
  public enum DialedDebugHooks {
    public static func configure(_ environment: [String: String]) -> DebugSettings {
      DebugSettings(
        apiBaseURL: environment["API_BASE_URL"].flatMap { URL(string: $0) },
        stubScenario: environment["DIALED_STUB_SCENARIO"],
        specimen: environment["DIALED_SPECIMEN"].flatMap(Specimen.init)
      )
    }
  }

  public struct DebugSettings: Equatable, Sendable {
    public let apiBaseURL: URL?
    public let stubScenario: String?
    /// The specimen to show in place of the app.
    public let specimen: Specimen?
  }

  /// A screen that shows every value of one design contract.
  public enum Specimen: String, Sendable {
    case color
    case form
    case icon
    case motion
    case primitives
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
  }
#endif
