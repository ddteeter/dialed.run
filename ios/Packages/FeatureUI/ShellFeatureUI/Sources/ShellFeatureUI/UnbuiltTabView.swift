public import Shell
public import SwiftUI
import DialedDesignSystem
import DialedDomain

/// A tab whose screen is still only on the website.
public struct UnbuiltTabView: View {
  private let tab: UnbuiltTab
  private let model: HomeModel

  public init(_ tab: UnbuiltTab, model: HomeModel) {
    self.tab = tab
    self.model = model
  }

  public var body: some View {
    switch tab {
    case .feed: Screen(.feed, title) { button }
    case .call: Screen(.call, title) { button }
    }
  }

  private var title: ScreenChrome {
    .tabRoot(Forms(tab.name.text))
  }

  private var button: some View {
    WebButton(tab.name, .ink) { model.open(tab) }
  }
}
