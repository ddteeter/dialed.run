// Written by ios/scripts/design-gen. Do not edit.

public extension TypeStep {
  static let display = TypeStep(
    name: "display", family: .display, size: 32,
    lineHeight: 1.05, tracking: -0.035, isUppercase: true,
    relativeTo: .largeTitle, largest: .accessibility2
  )
  static let title = TypeStep(
    name: "title", family: .display, size: 24,
    lineHeight: 1.1, tracking: -0.03, isUppercase: false,
    relativeTo: .title2, largest: .accessibility2
  )
  static let heading = TypeStep(
    name: "heading", family: .display, size: 19,
    lineHeight: 1.2, tracking: -0.025, isUppercase: false,
    relativeTo: .title3, largest: .accessibility5
  )
  static let lead = TypeStep(
    name: "lead", family: .text, size: 17,
    lineHeight: 1.5, tracking: 0, isUppercase: false,
    relativeTo: .body, largest: .accessibility5
  )
  static let body = TypeStep(
    name: "body", family: .text, size: 15,
    lineHeight: 1.5, tracking: 0, isUppercase: false,
    relativeTo: .subheadline, largest: .accessibility5
  )
  static let small = TypeStep(
    name: "small", family: .text, size: 13,
    lineHeight: 1.45, tracking: 0, isUppercase: false,
    relativeTo: .footnote, largest: .accessibility5
  )
  static let micro = TypeStep(
    name: "micro", family: .text, size: 12,
    lineHeight: 1.4, tracking: 0, isUppercase: false,
    relativeTo: .caption, largest: .accessibility5
  )
  static let field = TypeStep(
    name: "field", family: .text, size: 16,
    lineHeight: 1.4, tracking: 0, isUppercase: false,
    relativeTo: .callout, largest: .accessibility5
  )
  static let monoXs = TypeStep(
    name: "mono-xs", family: .mono, size: 10,
    lineHeight: 1.3, tracking: 0.1, isUppercase: true,
    relativeTo: .caption2, largest: .accessibility5
  )
  static let monoSm = TypeStep(
    name: "mono-sm", family: .mono, size: 11,
    lineHeight: 1.4, tracking: 0.06, isUppercase: true,
    relativeTo: .caption2, largest: .accessibility5
  )
  static let monoMd = TypeStep(
    name: "mono-md", family: .mono, size: 13,
    lineHeight: 1.45, tracking: 0.02, isUppercase: false,
    relativeTo: .footnote, largest: .accessibility5
  )
  static let monoLg = TypeStep(
    name: "mono-lg", family: .mono, size: 22,
    lineHeight: 1.2, tracking: 0.02, isUppercase: false,
    relativeTo: .title2, largest: .accessibility2
  )

  /// No mono text is drawn smaller than this at the default text size.
  static let monoFloor: Double = 11

  /// Every one, in the contract's order.
  static let all: [TypeStep] = [
    .display, .title, .heading, .lead, .body, .small, .micro, .field, .monoXs, .monoSm, .monoMd,
    .monoLg
  ]
}
