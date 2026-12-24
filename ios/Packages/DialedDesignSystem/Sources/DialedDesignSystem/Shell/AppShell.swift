public import DialedDomain
public import SwiftUI
import DialedDesignCore

/// The signed-in app: the system's tab bar, and the button that logs a run
/// from any tab (iOS-1 item 7a). The bar keeps its size when a page scrolls.
/// Going from tab to tab is a cut, and taps are silent (item 7d).
public struct AppShell<Page: View>: View {
  @Binding private var tab: AppTab
  private let logRun: () -> Void
  private let page: (AppTab) -> Page

  /// `page` answers a tab's first screen in a navigation stack of its own, so
  /// each tab keeps its place.
  public init(
    _ tab: Binding<AppTab>, logRun: @escaping () -> Void,
    @ViewBuilder page: @escaping (AppTab) -> Page
  ) {
    _tab = tab
    self.logRun = logRun
    self.page = page
  }

  public var body: some View {
    TabView(selection: $tab) {
      ForEach(AppTab.allCases, id: \.self) { tab in
        Tab(tab.name.text, image: tab.glyph.name, value: tab) { page(tab) }
      }
    }
    .tabBarMinimizeBehavior(.never)
    .tabViewBottomAccessory { LogRunButton(action: logRun) }
  }
}

private extension AppTab {
  /// The app's asset catalogue holds the bar's images under these names.
  var glyph: Glyph {
    switch self {
    case .feed: Glyph.feed
    case .closet: Glyph.closet
    case .call: Glyph.call
    case .you: Glyph.profile
    }
  }
}
