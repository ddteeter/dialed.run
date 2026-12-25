import Foundation

/// One thing `checkScreen` found, as `ios/scripts/results` reads it
/// (docs/ios/testing.md, "The check files"). A field a kind does not have is
/// left out of its line.
struct Finding: Encodable, Equatable {
  enum Kind: String, Encodable {
    case audit, target, transcript, ax5, visit
  }

  let kind: Kind
  let screen: String
  let state: String
  var type: String?
  var description: String?
  var detail: String?
  var id: String?
  var label: String?
  var shot: String?
  var width: Double?
  var height: Double?
  var maxX: Double?
  var diff: String?
}

/// The folder a run's checks go to, `DIALED_CHECKS_DIR`. The simulator shares
/// the Mac's disk, so a path from the Mac is one here. Without it (a run from
/// Xcode) they go to a folder of their own.
struct CheckFiles {
  let folder: URL

  init(environment: [String: String] = ProcessInfo.processInfo.environment) {
    folder = environment["DIALED_CHECKS_DIR"].map { URL(filePath: $0, directoryHint: .isDirectory) }
      ?? FileManager.default.temporaryDirectory.appending(path: "dialed-checks", directoryHint: .isDirectory)
  }

  /// Adds the findings to the test's own file, one JSON object a line.
  func write(_ findings: [Finding], test: String) throws {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    let lines = try findings.map { finding in
      try (String(bytes: encoder.encode(finding), encoding: .utf8) ?? "") + "\n"
    }
    let file = folder.appending(path: "\(test).jsonl")
    let before = FileManager.default.fileExists(atPath: file.path) ? try String(contentsOf: file, encoding: .utf8) : ""
    try write(before + lines.joined(), to: file)
  }

  func write(_ text: String, to file: URL) throws {
    try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    try text.write(to: file, atomically: true, encoding: .utf8)
  }
}
