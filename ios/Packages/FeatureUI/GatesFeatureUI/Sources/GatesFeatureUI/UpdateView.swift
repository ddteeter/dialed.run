public import SwiftUI
import DialedDesignSystem
import DialedDomain

/// This version is too old for the server, and nothing else works until it is
/// updated (iOS-2 item 14).
public struct UpdateView: View {
  @Environment(\.openURL) private var openURL

  public init() {}

  public var body: some View {
    Screen(.update, .signedOut) {
      Heading(.gate(.updateTitle), .screen)
      Words(.gate(.updateWhy))
      ActionButton(.gate(.updateOpen), .ink, action: open)
    }
  }

  /// The TestFlight app, which lists this one. Our own page in it is never in
  /// the app.
  private func open() {
    if let testFlight = URL(string: "itms-beta://") {
      openURL(testFlight)
    }
  }
}
