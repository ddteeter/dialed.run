/// A user-facing string. A view never holds a literal string; it asks for
/// one of these, so copy changes in one place. The words are in `Copy/`, in
/// one file per feature, and one per set that no feature owns.
///
/// To add a set, add `Copy/<Name>.swift`: an enum whose raw values are the
/// words, and a `CopyKey` function that takes one of its cases.
public struct CopyKey: Equatable, Sendable {
  /// The English words.
  public let text: String

  init(_ text: String) {
    self.text = text
  }

  /// The words of a key that counts something, which write the number as
  /// `{count}`.
  public func text(_ count: Int) -> String {
    text.replacing("{count}", with: "\(count)")
  }
}
