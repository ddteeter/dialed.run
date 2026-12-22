import DialedDesignCore
import DialedDomain
import SwiftUI

/// The round "+" beside the tab bar. It starts a task and is never a tab.
struct LogRunButton: View {
  let action: () -> Void

  var body: some View {
    IconButton(.add, label: .logARun, action: action)
      .padding(Space.step2)
      .glassEffect(.regular.interactive(), in: .circle)
  }
}

extension View {
  /// Puts a button at the bar's trailing side. PROVISIONAL (design 408): not
  /// yet seen on a simulator, so whether the bar leaves room is unproven.
  func besideTabBar(@ViewBuilder _ button: () -> some View) -> some View {
    overlay(alignment: .bottomTrailing) { button().padding(.trailing, Space.step5) }
  }
}
