public import DialedDesignCore
public import DialedDomain
public import SwiftUI

/// A bounded, measured value in the brand's brackets: `[38–46°]`. The brackets
/// are drawn, not said. They take the value's colour; pink ones belong to the
/// `Wordmark` alone.
public struct Bracketed: View {
  private let value: Forms
  private let step: MonoStep
  private let role: Role

  public init(_ value: Forms, _ step: MonoStep = .small, in role: Role = .ink) {
    self.value = value
    self.step = step
    self.role = role
  }

  public var body: some View {
    MonoText(Forms(shown: "[\(value.shown)]", said: value.said), step, in: role)
  }
}
