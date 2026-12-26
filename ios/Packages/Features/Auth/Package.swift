// swift-tools-version: 6.2
// A logic package (docs/ios/workplan/05-testing.md, section 2): it builds
// for macOS and iOS, imports no UI or Apple service framework, and is held
// to the bar (D-258).
// Signing in and out.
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
  name: "Auth",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [.library(name: "Auth", targets: ["Auth"])],
  dependencies: [
    .package(path: "../../DialedAPI"),
    .package(path: "../../DialedDesignCore"),
    .package(path: "../../DialedDomain")
  ],
  targets: [
    .target(
      name: "Auth",
      dependencies: [
        .product(name: "DialedAPI", package: "DialedAPI"),
        .product(name: "DialedDesignCore", package: "DialedDesignCore"),
        .product(name: "DialedDomain", package: "DialedDomain")
      ],
      swiftSettings: strict
    ),
    .testTarget(
      name: "AuthTests",
      dependencies: [
        "Auth",
        .product(name: "DialedAPI", package: "DialedAPI"),
        .product(name: "DialedDesignCore", package: "DialedDesignCore"),
        .product(name: "DialedDomain", package: "DialedDomain")
      ],
      swiftSettings: strict
    )
  ]
)
