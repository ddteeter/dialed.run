import AuthFeatureUI
import ClosetFeatureUI
import DialedDebugHooks
import DialedDesignSystem
import Gates
import GatesFeatureUI
import SwiftUI

/// The app's entry point. It holds no logic: `CompositionRoot` builds every
/// dependency, and screens come from the feature packages.
@main
struct DialedApp: App {
  private let root: CompositionRoot
  @State private var model: RootModel

  init() {
    let root = CompositionRoot(environment: ProcessInfo.processInfo.environment)
    self.root = root
    _model = State(initialValue: root.rootModel())
  }

  var body: some Scene {
    WindowGroup {
      DebugScreen(root.debug) {
        RootView(model: model) {
          SignInView(model: root.signInModel())
        } finishFirst: { unfinished in
          FinishFirstView(model: FinishFirstModel(unfinished, root: model))
        } home: {
          ClosetView(model: root.closetModel(root: model))
        }
        .environment(\.website, root.website)
      }
    }
  }
}
