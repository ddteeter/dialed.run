public import DialedDomain
public import SwiftUI
import DialedDesignCore

/// The root of every screen: the page's ground, one scrolling column with the
/// gutters, and the bar over it. It carries the screen's id, `screen.<id>`,
/// which is how a test's page object waits for the screen and how
/// `checkScreen` finds what to scroll.
public struct Screen<Content: View>: View {
  private let id: ScreenID
  private let chrome: ScreenChrome
  private let content: Content

  /// A screen with no title of its own passes no `chrome`.
  public init(
    _ id: ScreenID, _ chrome: ScreenChrome = .untitled, @ViewBuilder content: () -> Content
  ) {
    self.id = id
    self.chrome = chrome
    self.content = content()
  }

  public var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: Space.step5) {
        if case let .tabRoot(title) = chrome {
          Heading(title, .screen)
        }
        if chrome == .signedOut {
          Wordmark()
        }
        content
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.vertical, chrome.isUnderBar ? 0 : Space.step5)
    }
    .contentMargins(.horizontal, chrome.isUnderBar ? 0 : Space.step5, for: .scrollContent)
    // The page fades out behind Log a run and the tab bar. The softer style lets
    // a photo through, and the glass then hides its own label (#1970).
    .scrollEdgeEffectStyle(.hard, for: .bottom)
    .ground(.page)
    .modifier(ScreenBar(chrome: chrome))
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("screen.\(id.rawValue)")
  }
}
