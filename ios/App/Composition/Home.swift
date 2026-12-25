import Gates
import Shell

extension CompositionRoot {
  func homeModel(root: RootModel) -> HomeModel {
    HomeModel {
      await root.askAgain()
    } signOut: {
      try await root.signOut()
    }
  }
}
