/// One value the server could not take: where it is in the request, and the
/// code for why. It has no words; the app's own copy has those.
public struct FormIssue: Equatable, Sendable {
  public let path: [String]
  public let code: String

  public init(path: [String], code: String) {
    self.path = path
    self.code = code
  }
}

/// The fields of one form, in the order they are drawn. A raw value is the
/// field's place in the request, with a dot between its parts.
public protocol FormFieldName: RawRepresentable<String>, CaseIterable, Hashable, Sendable {
  /// Its name on screen, over the field and in the list of fixes.
  var label: String { get }
  /// Whether it is typed in. Return skips one that is not.
  var takesText: Bool { get }
}

public extension FormFieldName {
  var takesText: Bool {
    true
  }

  /// The field Return moves to. None after the last, where it submits.
  var next: Self? {
    Self.allCases.drop { $0 != self }.dropFirst().first(where: \.takesText)
  }
}

/// What a finished submit says once, before anything takes focus.
public enum FormStatus: Equatable, Sendable {
  case oneFieldNeedsAFix
  case fieldsNeedAFix(Int)
  /// Nothing was saved, and the fix is not in the form.
  case failed(String)
  case succeeded(String)
}

/// Where focus goes once that is said.
public enum FormFocus<Field: Hashable & Sendable>: Hashable, Sendable {
  case field(Field)
  case summary
  case retry
}

/// How a submit ended.
public struct FormLanding<Field: Hashable & Sendable>: Equatable, Sendable {
  /// Which submit it was, so that two that end alike are both said.
  public let attempt: Int
  public let status: FormStatus
  /// Nothing where focus stays: a success moves the screen, not the reader.
  public let focus: FormFocus<Field>?
}

/// A form between its submits (`docs/product.md`, Forms & failure).
public struct FormModel<Field: FormFieldName>: Equatable, Sendable {
  /// The words under each marked field.
  public private(set) var messages: [Field: String] = [:]
  /// Why nothing was saved, when no field is to blame.
  public private(set) var failure: String?
  /// While true the fields are read-only and the button breathes.
  public private(set) var isSending = false
  /// How the latest submit ended.
  public private(set) var landing: FormLanding<Field>?
  private var attempts = 0

  public init() {}

  /// The marked fields in the form's own order, when there are enough of them
  /// to need a list. One is marked where it is, with no list between it and
  /// the runner.
  public var summary: [Field] {
    let marked = Field.allCases.filter { messages[$0] != nil }
    return marked.count > 1 ? marked : []
  }

  /// Starts a submit. False when one is on its way already, and the caller
  /// then sends nothing: the button is never disabled.
  public mutating func begin() -> Bool {
    if isSending {
      return false
    }
    isSending = true
    attempts += 1
    failure = nil
    return true
  }

  public mutating func succeed(saying sentence: String) {
    messages = [:]
    land(.succeeded(sentence), on: nil)
  }

  /// Nothing was saved, and no field is to blame. None stays marked.
  public mutating func fail(saying sentence: String) {
    messages = [:]
    failure = sentence
    land(.failed(sentence), on: .retry)
  }

  /// The server refused values. `words` gives a field's sentence for a code,
  /// and each field shows its first. Issues that name nothing this form draws
  /// are no fix the runner can make, so alone they are the `otherwise` failure.
  public mutating func refuse(
    _ issues: [FormIssue], otherwise sentence: String, words: (Field, String) -> String
  ) {
    let found = issues.reduce(into: [Field: String]()) { found, issue in
      guard let field = Field(rawValue: issue.path.joined(separator: ".")) else { return }
      found[field] = found[field] ?? words(field, issue.code)
    }
    guard let first = Field.allCases.first(where: { found[$0] != nil }) else {
      fail(saying: sentence)
      return
    }
    messages = found
    if found.count == 1 {
      land(.oneFieldNeedsAFix, on: .field(first))
    } else {
      land(.fieldsNeedAFix(found.count), on: .summary)
    }
  }

  /// The submit ended with something the app's root answers, such as a lapsed
  /// session. Nothing is marked or said here, and the form can be sent again.
  public mutating func setAside() {
    isSending = false
  }

  /// The runner changed a field: its mark goes at once, and nothing is checked
  /// until the next submit.
  public mutating func edited(_ field: Field) {
    messages[field] = nil
  }

  private mutating func land(_ status: FormStatus, on focus: FormFocus<Field>?) {
    isSending = false
    landing = FormLanding(attempt: attempts, status: status, focus: focus)
  }
}
