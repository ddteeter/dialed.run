import Foundation

/// One value kept as one JSON file, left out of the phone's backups.
struct KeptFile<Value: Codable>: Sendable {
  let url: URL

  /// Nothing when none was kept, or when another build kept one this build
  /// cannot read. Throws when the file is there and may not be read now.
  func read() throws -> Value? {
    let data: Data
    do {
      data = try Data(contentsOf: url)
    } catch CocoaError.fileReadNoSuchFile {
      return nil
    }
    return try? JSONDecoder().decode(Value.self, from: data)
  }

  func write(_ value: Value) throws {
    try FileManager.default.createDirectory(
      at: url.deletingLastPathComponent(), withIntermediateDirectories: true
    )
    try JSONEncoder().encode(value).write(to: url, options: .atomic)
    var kept = url
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try kept.setResourceValues(values)
  }

  func remove() throws {
    do {
      try FileManager.default.removeItem(at: url)
    } catch CocoaError.fileNoSuchFile {}
  }
}
