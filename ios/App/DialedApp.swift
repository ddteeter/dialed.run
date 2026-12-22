import DialedDebugHooks
import ShellFeatureUI
import SwiftUI

/// The app's entry point. It holds no logic: `CompositionRoot` builds every
/// dependency, and screens come from the feature packages.
@main
struct DialedApp: App {
  private let root = CompositionRoot(environment: ProcessInfo.processInfo.environment)

  var body: some Scene {
    WindowGroup {
      DebugScreen(root.debug) {
        PlaceholderView(model: root.placeholderModel())
      }
    }
  }
}
