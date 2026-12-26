// swift-tools-version: 6.2
// A logic package (docs/ios/workplan/05-testing.md, section 2): it builds
// for macOS and iOS, imports no UI or Apple service framework, and is held
// to the bar (D-258).
// The closet and its pieces.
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
  name: "Closet",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [.library(name: "Closet", targets: ["Closet"])],
  dependencies: [
    .package(path: "../../DialedAPI"),
    .package(path: "../../DialedClosetStore"),
    .package(path: "../../DialedDomain"),
    .package(path: "../../DialedMedia"),
    .package(path: "../../DialedPlatform"),
    .package(path: "../../DialedTestSupport")
  ],
  targets: [
    .target(
      name: "Closet",
      dependencies: [
        .product(name: "DialedAPI", package: "DialedAPI"),
        .product(name: "DialedClosetStore", package: "DialedClosetStore"),
        .product(name: "DialedDomain", package: "DialedDomain"),
        .product(name: "DialedMedia", package: "DialedMedia"),
        .product(name: "DialedPlatform", package: "DialedPlatform")
      ],
      swiftSettings: strict
    ),
    .testTarget(
      name: "ClosetTests",
      dependencies: [
        "Closet",
        .product(name: "DialedAPI", package: "DialedAPI"),
        .product(name: "DialedClosetStore", package: "DialedClosetStore"),
        .product(name: "DialedDomain", package: "DialedDomain"),
        .product(name: "DialedMedia", package: "DialedMedia"),
        .product(name: "DialedTestSupport", package: "DialedTestSupport")
      ],
      swiftSettings: strict
    )
  ]
)
