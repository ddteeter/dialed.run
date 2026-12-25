import DialedDesignCore
import DialedDomain
import SwiftUI

/// "+ Log a run", in the system's bottom accessory above the tab bar (owner,
/// 2026-12-22, #1953). It starts a task and is never a tab. The glass and the
/// height are the system's.
struct LogRunButton: View {
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      HStack(spacing: Space.step2) {
        Icon(.add)
        Text(verbatim: CopyKey.action(.logARun).text)
      }
      // The system's font, as on the bar below it: 17 points, semibold.
      .font(.headline)
      .foregroundStyle(.role(.ink))
      // All of the accessory answers a tap, not only the words.
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    // The bar caps its words at the largest text sizes, as it does a tab's, so
    // touching and holding shows them large, as it does a tab's.
    .accessibilityShowsLargeContentViewer {
      Text(verbatim: CopyKey.action(.logARun).text)
    }
  }
}
