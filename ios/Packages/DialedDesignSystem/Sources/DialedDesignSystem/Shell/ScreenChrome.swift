public import DialedDomain
import DialedDesignCore
import SwiftUI

/// What a screen has at its top (iOS-1 item 7b, iOS-2 item 5).
public enum ScreenChrome: Equatable, Sendable {
  /// A tab's first screen: our own title, and no system one.
  case tabRoot(Forms)
  /// A screen gone to from another: the system's Back button and small title.
  case pushed(String)
  /// The wordmark, which is on no other kind of screen.
  case signedOut
  /// A band that fills the top of the page and scrolls with it. The bar's
  /// buttons float on it, and the bar has no ground or title. The content sets
  /// its own gutters.
  case band
  case untitled

  var isUnderBar: Bool {
    self == .band
  }
}

struct ScreenBar: ViewModifier {
  let chrome: ScreenChrome

  func body(content: Content) -> some View {
    switch chrome {
    case let .pushed(title):
      content.navigationTitle(title).navigationBarTitleDisplayMode(.inline)
    case .band:
      content.toolbarBackgroundVisibility(.hidden, for: .navigationBar)
        .navigationBarTitleDisplayMode(.inline)
    case .signedOut, .tabRoot:
      content.navigationBarTitleDisplayMode(.inline).overlay(alignment: .top) { BehindTheClock() }
    case .untitled:
      content.navigationBarTitleDisplayMode(.inline)
    }
  }
}

/// The page's ground behind the clock, so nothing scrolls into view there. No
/// scroll edge style of the system's covers it on a screen whose bar is empty.
private struct BehindTheClock: View {
  var body: some View {
    Color.clear.frame(height: 0)
      .background(.role(.ground), ignoresSafeAreaEdges: .top)
      .allowsHitTesting(false)
      .accessibilityHidden(true)
  }
}
