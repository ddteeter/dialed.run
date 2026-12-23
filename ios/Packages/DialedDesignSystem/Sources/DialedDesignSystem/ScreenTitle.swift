public import DialedDomain
public import SwiftUI
import DialedDesignCore

/// A screen's title, from its copy key.
public struct ScreenTitle: View {
  private let key: CopyKey

  public init(_ key: CopyKey) {
    self.key = key
  }

  public var body: some View {
    Text(key.text)
      .typeStep(.title)
      .accessibilityAddTraits(.isHeader)
  }
}
