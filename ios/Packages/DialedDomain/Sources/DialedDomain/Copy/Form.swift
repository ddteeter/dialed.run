/// The words every form shares.
public enum FormCopy: String, CaseIterable, Sendable {
  case nothingSaved = "Nothing saved"
  case oneFix = "One field needs a fix."
  case manyFixes = "{count} fields need a fix."
  case tryAgain = "Try again"
  case show = "Show"
  case hide = "Hide"
}

public extension CopyKey {
  static func form(_ words: FormCopy) -> CopyKey {
    CopyKey(words.rawValue)
  }
}
