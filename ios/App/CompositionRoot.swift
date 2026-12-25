import DialedAdapters
import DialedDebugHooks

/// Builds the real dependencies once. The models screens bind to are made in
/// `Composition/`, in one file per feature. It
/// calls `DialedDebugHooks.configure(_:)` once, unconditionally: in Release
/// that reads nothing (docs/ios/workplan/05-testing.md, section 4).
struct CompositionRoot {
  let debug: DebugSettings
  let clock = SystemClock()

  init(environment: [String: String]) {
    debug = DialedDebugHooks.configure(environment)
  }
}
