// swift-tools-version: 6.2
// A logic package (docs/ios/workplan/05-testing.md, section 2): it builds
// for macOS and iOS, imports no UI or Apple service framework, and is held
// to the bar (D-258).
// Stubs and fakes, linked by tests and DialedDebugHooks only.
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
  name: "DialedTestSupport",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [.library(name: "DialedTestSupport", targets: ["DialedTestSupport"])],
  dependencies: [
    .package(path: "../DialedDomain"),
    .package(path: "../DialedPlatform")
  ],
  targets: [
    .target(
      name: "DialedTestSupport",
      dependencies: [
        .product(name: "DialedDomain", package: "DialedDomain"),
        .product(name: "DialedPlatform", package: "DialedPlatform")
      ],
      swiftSettings: strict
    ),
    .testTarget(
      name: "DialedTestSupportTests",
      dependencies: [
        "DialedTestSupport",
        .product(name: "DialedDomain", package: "DialedDomain"),
        .product(name: "DialedPlatform", package: "DialedPlatform")
      ],
      swiftSettings: strict
    )
  ]
)
