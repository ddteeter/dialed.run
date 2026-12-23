// swift-tools-version: 6.2
// An iOS-only package (docs/ios/workplan/05-testing.md, section 2): it is
// tested through xcodebuild and exempt from the mutation bar under
// docs/ios/workplan/04-swift-gates.md's rule. It names iOS alone, so the
// Swift pack builds it for iOS, and `swift test`, Periphery and mutation
// testing leave it out.
// A template: copy this folder to start an iOS-only package
// (docs/ios/workplan/05-testing.md, section 2), then rename the package and
// its target.
import PackageDescription

let strict: [SwiftSetting] = [
  .swiftLanguageMode(.v6),
  .treatAllWarnings(as: .error),
  .strictMemorySafety(),
  .defaultIsolation(MainActor.self),
  .enableUpcomingFeature("ExistentialAny"),
  .enableUpcomingFeature("InternalImportsByDefault"),
  .enableUpcomingFeature("MemberImportVisibility"),
  .enableUpcomingFeature("NonisolatedNonsendingByDefault"),
  .enableUpcomingFeature("InferIsolatedConformances")
]

let package = Package(
  name: "TemplateIOS",
  platforms: [.iOS(.v26)],
  products: [.library(name: "TemplateIOS", targets: ["TemplateIOS"])],
  dependencies: [
  ],
  targets: [
    .target(
      name: "TemplateIOS",
      dependencies: [],
      swiftSettings: strict
    )
  ]
)
