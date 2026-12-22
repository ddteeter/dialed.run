public import SwiftUI
import DialedDesignCore

/// The `[dialed.run]` lockup, on signed-out screens only (iOS-1 item 7b). It is
/// lower case everywhere, and said once, as one word.
public struct Wordmark: View {
  public init() {}

  public var body: some View {
    Text("\(bracket("["))dialed\(Text(verbatim: ".run").foregroundStyle(.role(.muted)))\(bracket("]"))")
      .lettered(.title, .ink)
      .accessibilityLabel(Text(verbatim: "dialed.run"))
  }

  private func bracket(_ side: String) -> Text {
    Text(verbatim: side).foregroundStyle(.role(.coldText))
  }
}
