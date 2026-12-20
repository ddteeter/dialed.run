// swift-tools-version: 6.2
// An iOS-only package (docs/ios/workplan/05-testing.md, section 2): it is
// tested through xcodebuild and exempt from the mutation bar under
// docs/ios/workplan/04-swift-gates.md's rule. It still names macOS: the
// Swift pack builds every touched package on the macOS host at Stop
// (design 375), so nothing here may import an iOS-only framework yet.
// The brand's primitives; views only.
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
  .enableUpcomingFeature("InferIsolatedConformances"),
]

let package = Package(
  name: "DialedDesignSystem",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [.library(name: "DialedDesignSystem", targets: ["DialedDesignSystem"])],
  dependencies: [
    .package(path: "../DialedDomain"),
  ],
  targets: [
    .target(
      name: "DialedDesignSystem",
      dependencies: [.product(name: "DialedDomain", package: "DialedDomain")],
      swiftSettings: strict
    ),
  ]
)
