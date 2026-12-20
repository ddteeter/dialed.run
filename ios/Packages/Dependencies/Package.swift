// swift-tools-version: 6.2
// Every third-party package, declared once (D-259; docs/ios/workplan/
// 04-swift-gates.md, "The dependency allowlist"), so the app has one
// committed resolution: this package's Package.resolved is the pin. Each
// entry is `exact:` and on the Swift stack's allowlist; adding one is the
// owner's call. It declares none yet.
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
  name: "Dependencies",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [.library(name: "Dependencies", targets: ["Dependencies"])],
  dependencies: [],
  targets: [
    .target(name: "Dependencies", swiftSettings: strict)
  ]
)
