import DialedAdapters
import DialedDebugHooks
import Shell

/// Builds the real dependencies once, and the models screens bind to. It
/// calls `DialedDebugHooks.configure(_:)` once, unconditionally: in Release
/// that reads nothing (docs/ios/workplan/05-testing.md, section 4).
struct CompositionRoot {
  let debug: DebugSettings
  private let clock = SystemClock()

  init(environment: [String: String]) {
    debug = DialedDebugHooks.configure(environment)
  }

  func placeholderModel() -> PlaceholderModel {
    PlaceholderModel(clock: clock)
  }
}
