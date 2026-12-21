import Foundation
import Testing

/// The `ios/` folder: this file is
/// `ios/Packages/DialedArchitectureTests/Tests/DialedArchitectureTests/`.
private let iosRoot = URL(filePath: #filePath)
  .deletingLastPathComponent()
  .deletingLastPathComponent()
  .deletingLastPathComponent()
  .deletingLastPathComponent()
  .deletingLastPathComponent()

private func text(_ relative: String) throws -> String {
  try String(contentsOf: iosRoot.appending(path: relative), encoding: .utf8)
}

/// Every `.swift` file under a folder of `ios/`, as `(path, text)`.
private func swiftSources(under relative: String) throws -> [(String, String)] {
  let folder = iosRoot.appending(path: relative)
  let walker = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: nil)
  let urls = (walker?.allObjects ?? []).compactMap { $0 as? URL }
  return try urls
    .filter { $0.pathExtension == "swift" }
    .map { try ($0.path(percentEncoded: false), String(contentsOf: $0, encoding: .utf8)) }
}

/// The names `public protocol <Name>` declares in `source`.
func publicProtocols(in source: String) -> Set<String> {
  let pattern = /public\s+protocol\s+(\w+)/
  return Set(source.matches(of: pattern).map { String($0.output.1) })
}

/// What is wrong with one adapter source: each top-level public declaration
/// that is not a type conforming to one of `protocols`. A top-level line is
/// one with no indentation; attributes before the declaration are skipped.
func surfaceProblems(in source: String, protocols: Set<String>) -> [String] {
  let declaration = /^public\s+(?:final\s+)?(?:struct|class|enum|actor)\s+(\w+)\s*:\s*([^{]+)/
  return source.split(separator: "\n", omittingEmptySubsequences: true).compactMap { raw in
    let line = String(raw).replacing(/^(?:@\w+(?:\([^)]*\))?\s+)+/, with: "")
    guard line.hasPrefix("public "), !line.hasPrefix("public import ") else {
      return nil
    }
    guard let match = line.firstMatch(of: declaration) else {
      return "not a conforming type: \(line)"
    }
    let conformances = match.output.2.split(separator: ",").map {
      $0.trimmingCharacters(in: .whitespaces)
    }
    return conformances.contains(where: protocols.contains)
      ? nil
      : "\(match.output.1) conforms to no DialedPlatform protocol"
  }
}

/// What is wrong with one UI package manifest: no MainActor default in its
/// settings, or a regular target that does not take those settings.
func isolationProblems(inManifest manifest: String) -> [String] {
  var problems: [String] = []
  if !manifest.contains(".defaultIsolation(MainActor.self)") {
    problems.append("its settings have no .defaultIsolation(MainActor.self)")
  }
  let targets = manifest.components(separatedBy: ".target(").dropFirst()
  for target in targets {
    let body = target.components(separatedBy: ".testTarget(")[0]
    if !body.contains("swiftSettings: strict") {
      problems.append("a target does not take the strict settings")
    }
  }
  return problems
}

/// What is wrong with the XcodeGen spec: an actor isolation other than
/// MainActor outside the UI test target, which XCTest's initializers need.
func appIsolationProblems(inSpec spec: String) -> [String] {
  var target = ""
  var problems: [String] = []
  var sawMainActor = false
  for line in spec.split(separator: "\n") {
    if let name = line.firstMatch(of: /^  (\w+):$/) {
      target = String(name.output.1)
    }
    guard let setting = line.firstMatch(of: /SWIFT_DEFAULT_ACTOR_ISOLATION:\s*(\w+)/) else {
      continue
    }
    let value = String(setting.output.1)
    if value == "MainActor" {
      sawMainActor = true
    } else if target != "DialedUITests" {
      problems.append("\(target) sets \(value)")
    }
  }
  if !sawMainActor {
    problems.append("no SWIFT_DEFAULT_ACTOR_ISOLATION: MainActor")
  }
  return problems
}

struct AdapterSurfaceTests {
  @Test func `the adapters export only types that conform to a platform protocol`() throws {
    let protocols = try swiftSources(under: "Packages/DialedPlatform/Sources")
      .reduce(into: Set<String>()) { $0.formUnion(publicProtocols(in: $1.1)) }
    #expect(!protocols.isEmpty)
    let sources = try swiftSources(under: "Packages/DialedAdapters/Sources")
    #expect(!sources.isEmpty)
    for (path, source) in sources {
      #expect(surfaceProblems(in: source, protocols: protocols) == [], "\(path)")
    }
  }

  @Test func `a free function, an extension or a type of its own is refused`() {
    let protocols: Set = ["Clock"]
    let source = """
    public import Foundation
    public struct SystemClock: Clock {
      public init() {}
    }
    @MainActor public final class Helper: Sendable {}
    public func round(_ value: Double) -> Double { value }
    public extension Date {}
    """
    #expect(surfaceProblems(in: source, protocols: protocols) == [
      "Helper conforms to no DialedPlatform protocol",
      "not a conforming type: public func round(_ value: Double) -> Double { value }",
      "not a conforming type: public extension Date {}"
    ])
  }

  @Test func `protocols are read from their declarations`() {
    let source = "public protocol Clock: Sendable {}\nprotocol Hidden {}\npublic  protocol Store {}"
    #expect(publicProtocols(in: source) == ["Clock", "Store"])
  }
}

struct DefaultIsolationTests {
  @Test(arguments: [
    "Packages/DialedDesignSystem/Package.swift",
    "Packages/_template-ios/Package.swift"
  ])
  func `a UI package defaults to the main actor`(manifest: String) throws {
    #expect(try isolationProblems(inManifest: text(manifest)) == [])
  }

  @Test func `every feature UI package defaults to the main actor`() throws {
    let folder = iosRoot.appending(path: "Packages/FeatureUI")
    let packages = try FileManager.default.contentsOfDirectory(atPath: folder.path(percentEncoded: false))
      .filter { !$0.hasPrefix(".") }
    #expect(!packages.isEmpty)
    for package in packages {
      let manifest = try text("Packages/FeatureUI/\(package)/Package.swift")
      #expect(isolationProblems(inManifest: manifest) == [], "\(package)")
    }
  }

  @Test func `the app defaults to the main actor`() throws {
    #expect(try appIsolationProblems(inSpec: text("project.yml")) == [])
  }

  @Test func `a manifest without the setting, or a target without the settings, is refused`() {
    let manifest = """
    let strict: [SwiftSetting] = []
    .target(name: "A", swiftSettings: strict),
    .target(name: "B"),
    .testTarget(name: "ATests")
    """
    #expect(isolationProblems(inManifest: manifest) == [
      "its settings have no .defaultIsolation(MainActor.self)",
      "a target does not take the strict settings"
    ])
  }

  @Test func `only the UI test target may leave the main actor`() {
    let spec = """
    settings:
      base:
        SWIFT_DEFAULT_ACTOR_ISOLATION: MainActor
    targets:
      Dialed:
        settings:
          SWIFT_DEFAULT_ACTOR_ISOLATION: nonisolated
      DialedUITests:
        settings:
          SWIFT_DEFAULT_ACTOR_ISOLATION: nonisolated
    """
    #expect(appIsolationProblems(inSpec: spec) == ["Dialed sets nonisolated"])
    #expect(appIsolationProblems(inSpec: "targets:\n") == ["no SWIFT_DEFAULT_ACTOR_ISOLATION: MainActor"])
  }
}
