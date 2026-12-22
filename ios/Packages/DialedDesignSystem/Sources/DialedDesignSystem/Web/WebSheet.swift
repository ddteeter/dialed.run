public import DialedDomain
public import Foundation
public import SwiftUI
import SafariServices

public extension EnvironmentValues {
  /// The website the app's pages are on. The app sets it once, at its root.
  @Entry var website: URL?
}

public extension View {
  /// Opens a page of the website over this screen, in the system's browser
  /// sheet. `closed` runs when it is put away, because what the runner did
  /// there may have changed what is shown here.
  func webPage(_ page: Binding<WebPage?>, closed: @escaping () -> Void) -> some View {
    modifier(WebSheet(page: page, closed: closed))
  }
}

private struct WebSheet: ViewModifier {
  @Environment(\.website) private var website
  @Binding var page: WebPage?
  let closed: () -> Void

  func body(content: Content) -> some View {
    content.sheet(item: $page, onDismiss: closed) { page in
      if let address = website?.appending(path: page.rawValue) {
        Browser(address: address).ignoresSafeArea()
      }
    }
  }
}

private struct Browser: UIViewControllerRepresentable {
  let address: URL

  func makeUIViewController(context _: Context) -> SFSafariViewController {
    SFSafariViewController(url: address)
  }

  func updateUIViewController(_: SFSafariViewController, context _: Context) {}
}
