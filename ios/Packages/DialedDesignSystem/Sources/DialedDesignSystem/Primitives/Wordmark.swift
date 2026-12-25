public import SwiftUI
import DialedDesignCore
import DialedDomain

/// The `[dialed.run]` lockup, on signed-out screens only (iOS-1 item 7b). It is
/// lower case everywhere, and said once, as one word.
public struct Wordmark: View {
  public init() {}

  public var body: some View {
    Text(lockup)
      .lettered(.title, .ink)
      .accessibilityLabel(Text(verbatim: CopyKey.shell(.placeholderTitle).text))
  }

  private var lockup: LocalizedStringKey {
    let name = Text(verbatim: CopyKey.shell(.brandName).text)
    let suffix = Text(verbatim: CopyKey.shell(.brandSuffix).text).foregroundStyle(.role(.muted))
    return "\(bracket("["))\(name)\(suffix)\(bracket("]"))"
  }

  private func bracket(_ side: String) -> Text {
    Text(verbatim: side).foregroundStyle(.role(.coldText))
  }
}
