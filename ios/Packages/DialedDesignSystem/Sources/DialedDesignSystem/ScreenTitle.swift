public import DialedDomain
public import SwiftUI

/// A screen's title, from its copy key. A placeholder primitive until the
/// design system's first package (07-design.md) brings the tokens.
public struct ScreenTitle: View {
  private let key: CopyKey

  public init(_ key: CopyKey) {
    self.key = key
  }

  public var body: some View {
    Text(key.text)
      .font(.largeTitle)
      .accessibilityAddTraits(.isHeader)
  }
}
