// swift-tools-version: 6.2
// Every third-party package, declared once (D-259; docs/ios/workplan/
// 04-swift-gates.md, "The dependency allowlist"), so the app has one
// committed resolution: this package's Package.resolved is the pin. Each
// entry is `exact:` and on the Swift stack's allowlist; adding one is the
// owner's call. The packages another one brings in are declared too, so every
// package that depends on this one resolves to the same versions.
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
  name: "Dependencies",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [.library(name: "Dependencies", targets: ["Dependencies"])],
  dependencies: [
    .package(url: "https://github.com/apple/swift-collections", exact: "1.7.7"),
    .package(url: "https://github.com/apple/swift-http-types", exact: "1.8.0"),
    .package(url: "https://github.com/apple/swift-openapi-runtime", exact: "1.13.4"),
    .package(url: "https://github.com/apple/swift-openapi-urlsession", exact: "1.4.0")
  ],
  targets: [
    .target(
      name: "Dependencies",
      dependencies: [
        .product(name: "DequeModule", package: "swift-collections"),
        .product(name: "HTTPTypes", package: "swift-http-types"),
        .product(name: "OpenAPIRuntime", package: "swift-openapi-runtime"),
        .product(name: "OpenAPIURLSession", package: "swift-openapi-urlsession")
      ],
      swiftSettings: strict
    )
  ]
)
