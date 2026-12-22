// swift-tools-version: 6.2
// A logic package (docs/ios/workplan/05-testing.md, section 2): it builds
// for macOS and iOS, imports no UI or Apple service framework, and is held
// to the bar (D-258).
// The protocols adapters implement (03-platform.md, Layering).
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
  name: "DialedPlatform",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [.library(name: "DialedPlatform", targets: ["DialedPlatform"])],
  dependencies: [
    .package(path: "../DialedDomain")
  ],
  targets: [
    .target(
      name: "DialedPlatform",
      dependencies: [.product(name: "DialedDomain", package: "DialedDomain")],
      swiftSettings: strict
    ),
    .testTarget(
      name: "DialedPlatformTests",
      dependencies: [
        "DialedPlatform",
        .product(name: "DialedDomain", package: "DialedDomain")
      ],
      swiftSettings: strict
    )
  ]
)
