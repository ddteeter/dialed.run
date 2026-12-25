public import DialedDesignCore
public import DialedDomain
public import SwiftUI

/// A sentence, or a name: anything that is not a heading or a measured value.
/// It wraps, and is never cut short.
public struct Words: View {
  private let words: String
  private let step: TypeStep
  private let role: Role

  public init(_ key: CopyKey, _ step: TypeStep = .body, in role: Role = .ink) {
    words = key.text
    self.step = step
    self.role = role
  }

  public var body: some View {
    Text(verbatim: words)
      .lettered(step, role)
      .multilineTextAlignment(.leading)
  }
}
