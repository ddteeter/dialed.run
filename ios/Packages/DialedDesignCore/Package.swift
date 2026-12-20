// swift-tools-version: 6.2
// A logic package (docs/ios/workplan/05-testing.md, section 2): it builds
// for macOS and iOS, imports no UI or Apple service framework, and is held
// to the bar (D-258).
// Tokens, the icon parser and form state (07-design.md).
import PackageDescription

let strict: [SwiftSetting] = [
  .swiftLanguageMode(.v6),
  .treatAllWarnings(as: .error),
  .strictMemorySafety(),
  .enableUpcomingFeature("ExistentialAny"),
  .enableUpcomingFeature("InternalImportsByDefault"),
  .enableUpcomingFeature("MemberImportVisibility"),
  .enableUpcomingFeature("NonisolatedNonsendingByDefault"),
  .enableUpcomingFeature("InferIsolatedConformances"),
]

let package = Package(
  name: "DialedDesignCore",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [.library(name: "DialedDesignCore", targets: ["DialedDesignCore"])],
  dependencies: [
  ],
  targets: [
    .target(
      name: "DialedDesignCore",
      dependencies: [],
      swiftSettings: strict
    ),
    .testTarget(
      name: "DialedDesignCoreTests",
      dependencies: ["DialedDesignCore"],
      swiftSettings: strict
    ),
  ]
)
