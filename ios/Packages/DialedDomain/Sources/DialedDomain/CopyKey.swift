/// Every user-facing string, by key. A view never holds a literal string;
/// it asks for a key, so copy changes in one place.
public enum CopyKey: String, CaseIterable, Sendable {
  case placeholderTitle = "placeholder.title"
  case brandName = "brand.name"
  case brandSuffix = "brand.suffix"
  case save = "action.save"
  case saving = "action.saving"
  case formNothingSaved = "form.nothingSaved"
  case formOneFix = "form.oneFix"
  case formManyFixes = "form.manyFixes"
  case formTryAgain = "form.tryAgain"
  case formShow = "form.show"
  case formHide = "form.hide"
  case logARun = "action.logARun"
  case tabFeed = "tab.feed"
  case tabCloset = "tab.closet"
  case tabCall = "tab.call"
  case tabYou = "tab.you"

  /// The English text for this key.
  public var text: String {
    switch self {
    case .placeholderTitle: "dialed.run"
    case .brandName: "dialed"
    case .brandSuffix: ".run"
    case .save: "Save"
    case .saving: "Saving"
    case .formNothingSaved: "Nothing saved"
    case .formOneFix: "One field needs a fix."
    case .formManyFixes: "{count} fields need a fix."
    case .formTryAgain: "Try again"
    case .formShow: "Show"
    case .formHide: "Hide"
    case .logARun: "Log a run"
    case .tabFeed: "Feed"
    case .tabCloset: "Closet"
    case .tabCall: "Call"
    case .tabYou: "You"
    }
  }

  /// The text of a key that counts something.
  public func text(_ count: Int) -> String {
    text.replacing("{count}", with: "\(count)")
  }
}
