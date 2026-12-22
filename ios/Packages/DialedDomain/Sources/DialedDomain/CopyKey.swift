/// Every user-facing string, by key. A view never holds a literal string;
/// it asks for a key, so copy changes in one place.
public enum CopyKey: String, CaseIterable, Sendable {
  case placeholderTitle = "placeholder.title"
  case brandName = "brand.name"
  case brandSuffix = "brand.suffix"

  /// The English text for this key.
  public var text: String {
    switch self {
    case .placeholderTitle: "dialed.run"
    case .brandName: "dialed"
    case .brandSuffix: ".run"
    }
  }
}
