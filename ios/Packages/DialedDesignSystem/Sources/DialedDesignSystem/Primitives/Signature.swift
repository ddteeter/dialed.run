public import SwiftUI
import DialedDesignCore

public extension EnvironmentValues {
  /// Whether text carries the step and role it is drawn in, for a conformance
  /// test to read. Only the debug screen turns it on.
  @Entry var signsText = false
}

extension View {
  /// Text in a step and a role. The signature is made of the same two, so it
  /// cannot disagree with what is drawn.
  func lettered(_ step: TypeStep, _ role: Role, _ weight: FontWeight = .regular) -> some View {
    typeStep(step, weight)
      .foregroundStyle(.role(role))
      .modifier(Signed(signature: "dr|\(step.name)|\(role.name)"))
  }
}

private struct Signed: ViewModifier {
  @Environment(\.signsText) private var isSigned
  let signature: String

  func body(content: Content) -> some View {
    content.accessibilityIdentifier(signature, isEnabled: isSigned)
  }
}
