// swift-tools-version: 6.2
// A logic package (docs/ios/workplan/05-testing.md, section 2): it builds
// for macOS and iOS, imports no UI or Apple service framework, and is held
// to the bar (D-258).
// Loads photos and keeps copies of them (#1973).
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
  name: "DialedMedia",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [.library(name: "DialedMedia", targets: ["DialedMedia"])],
  dependencies: [
    .package(path: "../DialedAPI"),
    .package(path: "../DialedPlatform")
  ],
  targets: [
    .target(
      name: "DialedMedia",
      dependencies: [
        .product(name: "DialedAPI", package: "DialedAPI"),
        .product(name: "DialedPlatform", package: "DialedPlatform")
      ],
      swiftSettings: strict
    ),
    .testTarget(
      name: "DialedMediaTests",
      dependencies: [
        "DialedMedia",
        .product(name: "DialedAPI", package: "DialedAPI"),
        .product(name: "DialedPlatform", package: "DialedPlatform")
      ],
      swiftSettings: strict
    )
  ]
)
