public import DialedDomain
public import Shell
public import SwiftUI
import DialedDesignSystem

/// The signed-in app: its four tabs, and Log a run above them (iOS-1 item 7a,
/// iOS-2 item 26). `page` answers each tab's first screen.
public struct HomeView<Page: View>: View {
  @State private var model: HomeModel
  private let page: (AppTab, HomeModel) -> Page

  /// It keeps the first model it is given for as long as it is on screen.
  public init(
    model: HomeModel, @ViewBuilder page: @escaping (AppTab, HomeModel) -> Page
  ) {
    _model = State(initialValue: model)
    self.page = page
  }

  public var body: some View {
    AppShell($model.tab, logRun: model.logRun) { tab in
      NavigationStack { page(tab, model) }
    }
    .webPage($model.page) {
      Task { await model.pageClosed() }
    }
  }
}
