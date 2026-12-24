public import DialedDomain
public import SwiftUI
import DialedDesignCore

/// A setting that saves the moment it changes, as a row with its switch at
/// the end. The system's own toggle underneath, so it is said and worked as one.
public struct BrandToggle: View {
  private let label: CopyKey
  @Binding private var isOn: Bool

  public init(_ label: CopyKey, isOn: Binding<Bool>) {
    self.label = label
    _isOn = isOn
  }

  public var body: some View {
    Toggle(isOn: $isOn) {
      Text(verbatim: label.text).lettered(TypeStep.body, .ink, .semibold)
    }
    .toggleStyle(BrandSwitch())
  }
}

private struct BrandSwitch: ToggleStyle {
  /// The contract's switch: 48 by 28, a 2 point edge and an 18 point thumb.
  private static let track = CGSize(width: 48, height: 28)
  private static let thumb: CGFloat = 18

  func makeBody(configuration: Configuration) -> some View {
    Button { configuration.isOn.toggle() } label: {
      HStack(spacing: Space.step4) {
        configuration.label.frame(maxWidth: .infinity, alignment: .leading)
        Circle()
          .fill(.role(configuration.isOn ? Role.accentInk : .ink))
          .frame(width: Self.thumb, height: Self.thumb)
          .padding(.horizontal, 5)
          .frame(
            width: Self.track.width, height: Self.track.height,
            alignment: configuration.isOn ? .trailing : .leading
          )
          .background { Capsule().fill(.role(Role.action)).opacity(configuration.isOn ? 1 : 0) }
          .overlay { Capsule().strokeBorder(.role(.ink), lineWidth: 2) }
          .flips(with: configuration.isOn)
      }
      .frame(minHeight: Height.target)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
  }
}
