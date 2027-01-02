public import DialedDesignCore
public import DialedDomain
public import Foundation
public import SwiftUI
import SafariServices

/// The website the app's pages are on, and whether they may open now.
public struct Website {
  let address: URL
  let door: WebsiteDoor

  public init(_ address: URL, door: WebsiteDoor) {
    self.address = address
    self.door = door
  }
}

public extension EnvironmentValues {
  /// The app sets it once, at its root.
  @Entry var website: Website?
  /// Runs each time a page of the website is put away, whichever screen opened
  /// it. The signed-in app sets it, because what the runner did there may have
  /// changed what another tab shows.
  @Entry var webPageClosed: @MainActor @Sendable () -> Void = {}
}

public extension View {
  /// Opens a page of the website over this screen, in the system's browser
  /// sheet. `closed` runs when it is put away, because what the runner did
  /// there may have changed what is shown here.
  func webPage(
    _ page: Binding<(some WebsitePage)?>, closed: @escaping () -> Void = {}
  ) -> some View {
    modifier(WebSheet(page: page, closed: closed))
  }
}

private struct WebSheet<Page: WebsitePage>: ViewModifier {
  @Environment(\.website) private var website
  @Environment(\.webPageClosed) private var webPageClosed
  @Binding var page: Page?
  let closed: () -> Void

  func body(content: Content) -> some View {
    content.sheet(item: $page) {
      closed()
      webPageClosed()
    } content: { page in
      if let website {
        BrowserPage(address: page.address(on: website.address), door: website.door)
      }
    }
  }
}

/// A page in the browser sheet, once pages may open. Every page the app opens
/// goes through it, also one of another website: they share what is stored.
struct BrowserPage: View {
  let address: URL
  let door: WebsiteDoor

  var body: some View {
    if door.state == .open {
      Browser(address: address, door: door).ignoresSafeArea()
    } else {
      WebsiteWait(door: door)
    }
  }
}

/// What a page shows until it may open. It then opens by itself.
private struct WebsiteWait: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(\.announcer) private var announcer
  let door: WebsiteDoor

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: Space.step4) {
        IconButton(.close, label: .action(.close)) { dismiss() }
          .frame(maxWidth: .infinity, alignment: .trailing)
        if door.state == .late {
          StaleNotice(
            .web(.notReady), age: nil, failures: door.lateWaits, isLoading: false,
            retry: door.tryAgain
          )
        } else {
          SlowLabel(Forms(CopyKey.web(.gettingReady).text), isLoading: true)
            .lettered(TypeStep.body, .ink)
            .onAppear { announcer.say(CopyKey.web(.gettingReady).text) }
        }
      }
      .padding(Space.step5)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .scrollBounceBehavior(.basedOnSize)
    .ground(.sheet)
    .presentationBackground(.role(Role.panel))
  }
}

private struct Browser: UIViewControllerRepresentable {
  let address: URL
  let door: WebsiteDoor

  func makeCoordinator() -> WebsiteDoor {
    door
  }

  func makeUIViewController(context: Context) -> SFSafariViewController {
    context.coordinator.pageOpened()
    return SFSafariViewController(url: address)
  }

  func updateUIViewController(_: SFSafariViewController, context _: Context) {}

  static func dismantleUIViewController(_: SFSafariViewController, coordinator: WebsiteDoor) {
    coordinator.pageClosed()
  }
}
