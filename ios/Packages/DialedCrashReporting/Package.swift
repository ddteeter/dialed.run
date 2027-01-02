// swift-tools-version: 6.2
// An iOS-only package, glue like DialedAdapters: Sentry behind
// DialedPlatform's `Telemetry` (design 419). It declares Sentry itself, the
// one third-party package outside Packages/Dependencies: SwiftPM unpacks
// 3.4 GB of Sentry's prebuilt frameworks, used or not, for every package
// that can see the pin. SentrySPM is the product built from source.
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
  name: "DialedCrashReporting",
  platforms: [.iOS(.v26)],
  products: [.library(name: "DialedCrashReporting", targets: ["DialedCrashReporting"])],
  dependencies: [
    .package(path: "../DialedPlatform"),
    .package(url: "https://github.com/getsentry/sentry-cocoa", exact: "9.37.1")
  ],
  targets: [
    .target(
      name: "DialedCrashReporting",
      dependencies: [
        .product(name: "DialedPlatform", package: "DialedPlatform"),
        .product(name: "SentrySPM", package: "sentry-cocoa")
      ],
      swiftSettings: strict
    ),
    .testTarget(
      name: "DialedCrashReportingTests",
      dependencies: [
        "DialedCrashReporting",
        .product(name: "SentrySPM", package: "sentry-cocoa")
      ],
      swiftSettings: strict
    )
  ]
)
