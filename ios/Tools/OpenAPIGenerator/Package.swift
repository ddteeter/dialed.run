// swift-tools-version: 6.2
// The tool that writes the API client, and nothing else: no package of the
// app depends on this one (REPO-09, design 396). Its version and its
// supporting packages' are on the Swift stack's allowlist (D-259), which
// test/architecture/ios-package-pins.node.test.ts holds Package.resolved to.
// `ios/scripts/regenerate-client` runs it.
import PackageDescription

let package = Package(
  name: "OpenAPIGenerator",
  platforms: [.macOS(.v26)],
  dependencies: [
    .package(url: "https://github.com/apple/swift-openapi-generator", exact: "1.14.4")
  ]
)
