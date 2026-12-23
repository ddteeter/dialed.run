import DialedDesignCore
import DialedDesignSystem
import SwiftUI
import Testing
import UIKit

/// The type steps as the app draws them (DES-06): each font is in the bundle
/// under its name, and each step's line follows Dynamic Type up to its cap.
struct TypographyTests {
  private nonisolated static let sizes: [(DynamicTypeSize, UIContentSizeCategory)] = [
    (.xSmall, .extraSmall), (.large, .large), (.xxxLarge, .extraExtraExtraLarge),
    (.accessibility2, .accessibilityLarge), (.accessibility3, .accessibilityExtraLarge),
    (.accessibility5, .accessibilityExtraExtraExtraLarge)
  ]

  @Test(arguments: [FontWeight.regular, .semibold, .bold], [false, true])
  func `every font name resolves`(weight: FontWeight, isBoldText: Bool) {
    for family in FontFamily.all {
      let name = family.fontName(weight, isBoldText: isBoldText)
      #expect(UIFont(name: name, size: 12)?.fontName == name)
    }
  }

  @Test(arguments: sizes)
  func `a line is the step's height at the scaled size`(
    size: DynamicTypeSize, category: UIContentSizeCategory
  ) throws {
    for step in TypeStep.all {
      let cap: UIContentSizeCategory = step.largest == .accessibility2
        ? .accessibilityLarge : .accessibilityExtraExtraExtraLarge
      let traits = UITraitCollection(preferredContentSizeCategory: min(category, cap))
      let style = try #require(Self.styles[step.relativeTo])
      let scaled = UIFontMetrics(forTextStyle: style).scaledValue(for: step.size, compatibleWith: traits)
      #expect(abs(height(of: "Ag", step, at: size) - scaled * step.lineHeight) <= 1, "\(step.name)")
    }
  }

  /// The styles the contract scales with, by UIKit's names.
  private static let styles: [TextStyle: UIFont.TextStyle] = [
    .largeTitle: .largeTitle, .title2: .title2, .title3: .title3, .body: .body, .callout: .callout,
    .subheadline: .subheadline, .footnote: .footnote, .caption: .caption1, .caption2: .caption2
  ]

  private func height(of text: String, _ step: TypeStep, at size: DynamicTypeSize) -> Double {
    let view = Text(verbatim: text).typeStep(step).dynamicTypeSize(size)
    return UIHostingController(rootView: view).sizeThatFits(in: CGSize(width: 1000, height: 1000)).height
  }
}
