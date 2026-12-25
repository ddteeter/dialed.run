@testable import DialedDesignCore
import Testing

struct FormModelTests {
  private enum Field: String, FormFieldName {
    case email
    case size = "garment.size"
    case note

    var label: String {
      rawValue
    }

    var takesText: Bool {
      self != .size
    }
  }

  private enum Plain: String, FormFieldName {
    case first, second

    var label: String {
      rawValue
    }
  }

  private var form = FormModel<Field>()

  private mutating func refuse(_ issues: (path: [String], code: String)...) {
    _ = form.begin()
    form.refuse(
      issues.map { FormIssue(path: $0.path, code: $0.code) }, otherwise: "Our end failed."
    ) { field, code in "\(field.rawValue) \(code)" }
  }

  @Test mutating func `a second press while one is on its way sends nothing`() {
    #expect(!form.isSending)
    let first = form.begin()
    #expect(first)
    #expect(form.isSending)
    let second = form.begin()
    #expect(!second)
    #expect(form.isSending)
  }

  @Test mutating func `one field is marked and takes focus, with no list`() {
    refuse((["garment", "size"], "too_big"))
    #expect(form.landing == FormLanding(attempt: 1, status: .oneFieldNeedsAFix, focus: .field(.size)))
    #expect(form.messages == [.size: "garment.size too_big"])
    #expect(form.summary.isEmpty)
    #expect(!form.isSending)
    #expect(form.failure == nil)
  }

  @Test mutating func `more are listed in the form's order, and the list takes focus`() {
    refuse((["note"], "too_big"), (["email"], "invalid_format"))
    #expect(form.landing == FormLanding(attempt: 1, status: .fieldsNeedAFix(2), focus: .summary))
    #expect(form.summary == [.email, .note])
  }

  @Test mutating func `a field shows its first message only`() {
    refuse((["email"], "first"), (["email"], "second"))
    #expect(form.messages == [.email: "email first"])
  }

  @Test mutating func `an issue with a field the form does not draw is left out`() {
    refuse((["elsewhere"], "invalid_type"), (["email"], "invalid_format"))
    #expect(form.landing?.status == .oneFieldNeedsAFix)
    #expect(form.messages == [.email: "email invalid_format"])
  }

  @Test mutating func `issues that name nothing here are a failure, never no fields to fix`() {
    refuse((["email"], "invalid_format"))
    refuse((["elsewhere"], "invalid_type"), ([], "unrecognized_keys"))
    #expect(form.landing == FormLanding(attempt: 2, status: .failed("Our end failed."), focus: .retry))
    #expect(form.messages.isEmpty)
    #expect(form.failure == "Our end failed.")
  }

  @Test mutating func `a failure marks no field and offers the retry`() {
    refuse((["email"], "invalid_format"))
    _ = form.begin()
    #expect(form.messages == [.email: "email invalid_format"])
    form.fail(saying: "Your connection dropped.")
    #expect(form.landing?.status == .failed("Your connection dropped."))
    #expect(form.landing?.focus == .retry)
    #expect(form.messages.isEmpty)
    #expect(!form.isSending)
    let again = form.begin()
    #expect(again)
    #expect(form.failure == nil)
  }

  @Test mutating func `two submits that end alike are told apart`() {
    _ = form.begin()
    form.fail(saying: "Our end failed.")
    let first = form.landing
    _ = form.begin()
    form.fail(saying: "Our end failed.")
    #expect(form.landing != first)
  }

  @Test mutating func `a success says so, clears the marks and leaves focus`() {
    refuse((["email"], "invalid_format"))
    _ = form.begin()
    form.succeed(saying: "Run logged.")
    #expect(form.landing == FormLanding(attempt: 2, status: .succeeded("Run logged."), focus: nil))
    #expect(form.messages.isEmpty)
    #expect(!form.isSending)
  }

  @Test mutating func `editing a field clears its mark and its row alone`() {
    refuse((["email"], "one"), (["note"], "two"), (["garment", "size"], "three"))
    form.edited(.email)
    #expect(form.summary == [.size, .note])
    form.edited(.size)
    #expect(form.summary.isEmpty)
    #expect(form.messages == [.note: "note two"])
  }

  @Test mutating func `what the root answers leaves the form ready, with nothing said`() {
    _ = form.begin()
    form.setAside()
    #expect(!form.isSending)
    #expect(form.failure == nil)
    #expect(form.landing == nil)
    #expect(form.messages.isEmpty)
  }

  @Test func `return goes to the next field that is typed in, and ends at the last`() {
    #expect(Field.email.next == .note)
    #expect(Field.size.next == .note)
    #expect(Field.note.next == nil)
    #expect(Plain.first.next == .second)
  }

  @Test func `the product's button is the same step in the display face`() {
    let step = TypeStep.body.inDisplayCapitals
    #expect(step.family == .display)
    #expect(step.isUppercase)
    #expect(step.size == TypeStep.body.size)
  }
}
