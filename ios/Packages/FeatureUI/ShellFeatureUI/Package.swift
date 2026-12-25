// swift-tools-version: 6.2
// An iOS-only package (docs/ios/workplan/05-testing.md, section 2): it is
// tested through xcodebuild and exempt from the mutation bar under
// docs/ios/workplan/04-swift-gates.md's rule. It names iOS alone, so the
// Swift pack builds it for iOS, and `swift test`, Periphery and mutation
// testing leave it out.
// The shell's views; each binds a model from Features/Shell.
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
  name: "ShellFeatureUI",
  platforms: [.iOS(.v26)],
  products: [.library(name: "ShellFeatureUI", targets: ["ShellFeatureUI"])],
  dependencies: [
    .package(path: "../../DialedDesignCore"),
    .package(path: "../../DialedDesignSystem"),
    .package(path: "../../DialedDomain"),
    .package(path: "../../Features/Shell")
  ],
  targets: [
    .target(
      name: "ShellFeatureUI",
      dependencies: [
        .product(name: "Shell", package: "Shell"),
        .product(name: "DialedDesignCore", package: "DialedDesignCore"),
        .product(name: "DialedDesignSystem", package: "DialedDesignSystem"),
        .product(name: "DialedDomain", package: "DialedDomain")
      ],
      swiftSettings: strict
    )
  ]
)
