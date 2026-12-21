// swift-tools-version: 6.2
// A logic package (docs/ios/workplan/05-testing.md, section 2): it builds
// for macOS and iOS, imports no UI or Apple service framework, and is held
// to the bar (D-258).
// Value types and pure rules; ScreenID and CopyKey.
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
  name: "DialedDomain",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [.library(name: "DialedDomain", targets: ["DialedDomain"])],
  dependencies: [
  ],
  targets: [
    .target(
      name: "DialedDomain",
      dependencies: [],
      swiftSettings: strict
    ),
    .testTarget(
      name: "DialedDomainTests",
      dependencies: ["DialedDomain"],
      resources: [.copy("Golden")],
      swiftSettings: strict
    )
  ]
)
