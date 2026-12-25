/// The words round a photo, wherever one is shown.
public enum PhotoCopy: String, CaseIterable, Sendable {
  case all = "Photos"
  case failed = "Photo didn't load"
}

public extension CopyKey {
  static func photo(_ words: PhotoCopy) -> CopyKey {
    CopyKey(words.rawValue)
  }
}
