import AuthFeatureUI
import ClosetFeatureUI
import DialedDebugHooks
import DialedDesignSystem
import DialedDomain
import Gates
import GatesFeatureUI
import Shell
import ShellFeatureUI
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
          HomeView(model: root.homeModel(root: model)) { tab, home in
            switch tab {
            case .feed: UnbuiltTabView(.feed, model: home)
            case .closet: ClosetView(model: root.closetModel(root: model))
            case .call: UnbuiltTabView(.call, model: home)
            case .you: YouView(model: home)
            }
          }
        }
        .environment(\.website, Website(root.website, door: root.websiteDoor))
      }
    }
  }
}
