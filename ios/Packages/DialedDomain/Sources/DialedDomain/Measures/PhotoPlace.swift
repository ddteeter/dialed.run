/// A photo's place among those shown together.
public struct PhotoPlace: Equatable, Sendable {
  private let index: Int
  private let count: Int

  /// `index` counts from 0.
  public init(_ index: Int, of count: Int) {
    self.index = index
    self.count = count
  }

  /// "Photo 1 of 2".
  public var words: String {
    "Photo \(index + 1) of \(count)"
  }

  /// What is said of one that did not load.
  public var failed: String {
    "\(words) didn't load"
  }

  /// What is drawn on the photo, or nothing on one alone.
  public var counter: Forms? {
    count < 2 ? nil : Forms(shown: "\(index + 1) / \(count)", said: words)
  }
}
