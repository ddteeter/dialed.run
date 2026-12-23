public import DialedDesignCore
public import SwiftUI

public extension View {
  /// Text in one step of the type scale. The size follows Dynamic Type up to
  /// the step's largest, the line height and tracking follow the size, and
  /// Bold Text swaps in the ruled heavier cut.
  func typeStep(_ step: TypeStep, _ weight: FontWeight = .regular) -> some View {
    // The cap goes outside, so what reads the text size reads a capped one.
    modifier(StepType(step: step, weight: weight))
      .dynamicTypeSize(...DynamicTypeSize(step.largest))
  }
}

private struct StepType: ViewModifier {
  @ScaledMetric private var size: Double
  @Environment(\.legibilityWeight) private var legibility
  private let step: TypeStep
  private let weight: FontWeight

  init(step: TypeStep, weight: FontWeight) {
    self.step = step
    self.weight = weight
    _size = ScaledMetric(wrappedValue: step.size, relativeTo: Font.TextStyle(step.relativeTo))
  }

  func body(content: Content) -> some View {
    content
      .font(.custom(fontName, size: step.size, relativeTo: Font.TextStyle(step.relativeTo)))
      .lineHeight(.exact(points: size * step.lineHeight))
      .tracking(size * step.tracking)
      .textCase(step.isUppercase ? .uppercase : nil)
  }

  private var fontName: String {
    step.family.fontName(weight, isBoldText: legibility == .bold)
  }
}
