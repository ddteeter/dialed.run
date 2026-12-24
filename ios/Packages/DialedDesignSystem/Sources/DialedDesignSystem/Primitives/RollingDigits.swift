public import DialedDesignCore
public import SwiftUI

/// A count that rolls when it changes, as a meter does, and swaps at once with
/// Reduce Motion on (iOS-1 item 7h).
public struct RollingDigits: View {
  private let value: Int
  private let step: MonoStep
  private let role: Role

  public init(_ value: Int, _ step: MonoStep = .small, in role: Role = .ink) {
    self.value = value
    self.step = step
    self.role = role
  }

  public var body: some View {
    Text(verbatim: value.description)
      .lettered(step.type, role)
      .rolls(with: value)
  }
}
