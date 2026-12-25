import Foundation

/// The copies on disk, each dated when it was fetched. The folder is left out
/// of the phone's backups.
struct PhotoFolder {
  let place: URL

  func read(_ address: PhotoAddress, at now: Date) -> Data? {
    let file = file(address)
    guard let fetched = fetched(file), isCurrent(address, age: now.timeIntervalSince(fetched)) else {
      return nil
    }
    return try? Data(contentsOf: file)
  }

  func keep(_ bytes: Data, for address: PhotoAddress, at now: Date) throws {
    if address.life == .never {
      return
    }
    try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
    var folder = place
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try folder.setResourceValues(values)
    let file = file(address)
    try bytes.write(to: file, options: .atomic)
    try FileManager.default.setAttributes([.modificationDate: now], ofItemAtPath: file.path)
  }

  func drop(_ address: PhotoAddress) {
    try? FileManager.default.removeItem(at: file(address))
  }

  /// Removes every copy. A folder that was never made is already empty.
  func empty() throws {
    do {
      try FileManager.default.removeItem(at: place)
    } catch CocoaError.fileNoSuchFile {}
  }

  private func file(_ address: PhotoAddress) -> URL {
    place.appending(path: address.fileName, directoryHint: .notDirectory)
  }

  private func fetched(_ file: URL) -> Date? {
    try? FileManager.default.attributesOfItem(atPath: file.path)[.modificationDate] as? Date
  }

  /// A copy dated in the future says the phone's clock moved, so its age is
  /// not known.
  private func isCurrent(_ address: PhotoAddress, age: TimeInterval) -> Bool {
    switch address.life {
    case .always: true
    case let .upTo(limit): (0 ..< limit).contains(age)
    case .never: false
    }
  }
}
