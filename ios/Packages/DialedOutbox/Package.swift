// swift-tools-version: 6.2
// A logic package (docs/ios/workplan/05-testing.md, section 2): it builds
// for macOS and iOS, imports no UI or Apple service framework, and is held
// to the bar (D-258).
// The file-based queue, drainer and read cache (PLAT-05).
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
  name: "DialedOutbox",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [.library(name: "DialedOutbox", targets: ["DialedOutbox"])],
  dependencies: [
  ],
  targets: [
    .target(
      name: "DialedOutbox",
      dependencies: [],
      swiftSettings: strict
    ),
    .testTarget(
      name: "DialedOutboxTests",
      dependencies: ["DialedOutbox"],
      swiftSettings: strict
    ),
  ]
)
