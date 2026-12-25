// swift-tools-version: 6.2
// A logic package (docs/ios/workplan/05-testing.md, section 2): it builds
// for macOS and iOS, imports no UI or Apple service framework, and is held
// to the bar (D-258).
// The closet's pieces, as the screens share them.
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
  name: "DialedClosetStore",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [.library(name: "DialedClosetStore", targets: ["DialedClosetStore"])],
  dependencies: [
    .package(path: "../DialedDomain"),
    .package(path: "../DialedPlatform"),
    .package(path: "../DialedTestSupport")
  ],
  targets: [
    .target(
      name: "DialedClosetStore",
      dependencies: [
        .product(name: "DialedDomain", package: "DialedDomain"),
        .product(name: "DialedPlatform", package: "DialedPlatform")
      ],
      swiftSettings: strict
    ),
    .testTarget(
      name: "DialedClosetStoreTests",
      dependencies: [
        "DialedClosetStore",
        .product(name: "DialedDomain", package: "DialedDomain"),
        .product(name: "DialedTestSupport", package: "DialedTestSupport")
      ],
      swiftSettings: strict
    )
  ]
)
