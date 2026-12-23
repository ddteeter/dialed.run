// swift-tools-version: 6.2
// Checks that read ios/ as text (docs/ios/workplan/04-swift-gates.md, GR-13):
// the adapters' public surface and each UI target's default isolation. The
// guardrails pack has no per-target setting and cannot see a public symbol,
// so these are tests. They read the files, so they run at ci and when this
// package changes, not when an adapter or a manifest does (GR-22 follows
// `.package(path:)` edges only).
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
  name: "DialedArchitectureTests",
  platforms: [.iOS(.v26), .macOS(.v26)],
  targets: [
    .testTarget(
      name: "DialedArchitectureTests",
      swiftSettings: strict
    )
  ]
)
