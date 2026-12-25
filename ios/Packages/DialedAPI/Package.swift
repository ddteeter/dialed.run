// swift-tools-version: 6.2
// A logic package (docs/ios/workplan/05-testing.md, section 2): it builds
// for macOS and iOS, imports no UI or Apple service framework, and is held
// to the bar (D-258).
// The generated client and its middleware (PLAT-13).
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
  name: "DialedAPI",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [.library(name: "DialedAPI", targets: ["DialedAPI"])],
  dependencies: [
    .package(path: "../Dependencies"),
    .package(path: "../DialedDomain"),
    .package(path: "../DialedPlatform"),
    .package(path: "../DialedTestSupport")
  ],
  targets: [
    .target(
      name: "DialedAPI",
      dependencies: [
        .product(name: "Dependencies", package: "Dependencies"),
        .product(name: "DialedDomain", package: "DialedDomain"),
        .product(name: "DialedPlatform", package: "DialedPlatform")
      ],
      swiftSettings: strict
    ),
    .testTarget(
      name: "DialedAPITests",
      dependencies: [
        "DialedAPI",
        .product(name: "Dependencies", package: "Dependencies"),
        .product(name: "DialedDomain", package: "DialedDomain"),
        .product(name: "DialedPlatform", package: "DialedPlatform"),
        .product(name: "DialedTestSupport", package: "DialedTestSupport")
      ],
      swiftSettings: strict
    )
  ]
)
