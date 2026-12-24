public import DialedDesignCore
public import DialedDomain
public import SwiftUI

/// The mono steps. The two small ones are drawn in capitals.
public enum MonoStep: CaseIterable, Sendable {
  case extraSmall
  case small
  case medium
  case large

  var type: TypeStep {
    switch self {
    case .extraSmall: TypeStep.monoXs
    case .small: TypeStep.monoSm
    case .medium: TypeStep.monoMd
    case .large: TypeStep.monoLg
    }
  }
}

/// A measured value: mono says that a number came from a sensor, not a person.
/// Never a sentence, and never a garment's name.
public struct MonoText: View {
  private let value: Forms
  private let step: MonoStep
  private let role: Role
  private let keepsCase: Bool

  /// `keepsCase` is for a value that must not shout, such as a handle.
  public init(
    _ value: Forms, _ step: MonoStep = .small, in role: Role = .ink, keepsCase: Bool = false
  ) {
    self.value = value
    self.step = step
    self.role = role
    self.keepsCase = keepsCase
  }

  public var body: some View {
    drawn
      .lettered(step.type, role)
      // Set even where the two forms are the same, so that capitals are only
      // drawn: a voice may spell a short word in capitals letter by letter.
      .accessibilityLabel(value.said)
  }

  @ViewBuilder private var drawn: some View {
    if keepsCase {
      Text(verbatim: value.shown).textCase(nil)
    } else {
      Text(verbatim: value.shown)
    }
  }
}
