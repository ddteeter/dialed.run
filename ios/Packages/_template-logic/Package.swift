// swift-tools-version: 6.2
// A logic package (docs/ios/workplan/05-testing.md, section 2): it builds
// for macOS and iOS, imports no UI or Apple service framework, and is held
// to the bar (D-258).
// A template: copy this folder to start a logic package
// (docs/ios/workplan/05-testing.md, section 2), then rename the package, its
// target and its test target.
import PackageDescription

let strict: [SwiftSetting] = [
  .swiftLanguageMode(.v6),
  .treatAllWarnings(as: .error),
  .strictMemorySafety(),
  .enableUpcomingFeature("ExistentialAny"),
  .enableUpcomingFeature("InternalImportsByDefault"),
  .enableUpcomingFeature("MemberImportVisibility"),
  .enableUpcomingFeature("NonisolatedNonsendingByDefault"),
  .enableUpcomingFeature("InferIsolatedConformances")
]

let package = Package(
  name: "TemplateLogic",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [.library(name: "TemplateLogic", targets: ["TemplateLogic"])],
  dependencies: [
  ],
  targets: [
    .target(
      name: "TemplateLogic",
      dependencies: [],
      swiftSettings: strict
    ),
    .testTarget(
      name: "TemplateLogicTests",
      dependencies: ["TemplateLogic"],
      swiftSettings: strict
    )
  ]
)
