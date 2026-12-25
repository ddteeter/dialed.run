public import DialedDesignCore
public import DialedDomain
public import SwiftUI

/// A button drawn as an icon alone. It has no default label, since an icon
/// says nothing to VoiceOver.
public struct IconButton: View {
  private let glyph: Glyph
  private let label: CopyKey
  private let action: () -> Void

  public init(_ glyph: Glyph, label: CopyKey, action: @escaping () -> Void) {
    self.glyph = glyph
    self.label = label
    self.action = action
  }

  public var body: some View {
    Button(action: action) {
      Icon(glyph)
        .frame(minWidth: Height.target, minHeight: Height.target)
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label.text)
  }
}
