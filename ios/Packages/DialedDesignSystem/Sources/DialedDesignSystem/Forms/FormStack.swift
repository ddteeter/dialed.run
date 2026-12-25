public import DialedDesignCore
public import DialedDomain
public import SwiftUI

/// What a field needs from the form it is in. A `FormStack` makes it.
public struct FormScope<Field: FormFieldName> {
  @Binding var form: FormModel<Field>
  let typing: FocusState<Field?>.Binding
  let reading: AccessibilityFocusState<FormFocus<Field>?>.Binding
  let submit: () -> Void

  /// A value the runner may change unless the form is on its way, and whose
  /// change takes its field's mark away. A field also writes its own text back
  /// as it takes focus, which is no change: a refusal moves focus to the field
  /// it marks, so its message would go as soon as it came.
  func editing<Value: Equatable>(_ field: Field, _ value: Binding<Value>) -> Binding<Value> {
    Binding {
      value.wrappedValue
    } set: { changed in
      if !form.isSending, changed != value.wrappedValue {
        value.wrappedValue = changed
        form.edited(field)
      }
    }
  }
}

/// A whole form: the list of fixes, its fields, the failure band and the
/// button, in the order the contract puts them. When a submit ends it says
/// one sentence, then moves focus to the fix.
public struct FormStack<Field: FormFieldName, Content: View>: View {
  @Environment(\.announcer) private var announcer
  @FocusState private var typing: Field?
  @AccessibilityFocusState private var reading: FormFocus<Field>?
  @Binding private var form: FormModel<Field>
  private let words: ButtonWords
  private let tone: ButtonTone
  private let kicker: CopyKey
  private let submit: () -> Void
  private let content: (FormScope<Field>) -> Content

  /// `submit` calls `begin()` and sends nothing where that is false. `kicker`
  /// opens every failure: signing in saves nothing, so it says its own.
  public init(
    _ form: Binding<FormModel<Field>>, _ words: ButtonWords, _ tone: ButtonTone = .action,
    ifItFails kicker: CopyKey = .form(.nothingSaved), submit: @escaping () -> Void,
    @ViewBuilder content: @escaping (FormScope<Field>) -> Content
  ) {
    _form = form
    self.words = words
    self.tone = tone
    self.kicker = kicker
    self.submit = submit
    self.content = content
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: Space.step4) {
      if !form.summary.isEmpty {
        ErrorSummary(form: form, kicker: kicker, reading: $reading) { move(to: .field($0)) }
      }
      content(FormScope(form: $form, typing: $typing, reading: $reading, submit: submit))
      if let failure = form.failure {
        FailureBand(kicker, because: failure) {
          RetryButton(failure, action: submit)
            .accessibilityFocused($reading, equals: .retry)
        }
      }
      SubmitButton(words, tone, isSending: form.isSending, action: submit)
    }
    .onChange(of: form.landing) { _, landing in
      guard let landing else { return }
      announcer.say(landing.status.sentence(after: kicker))
      guard let focus = landing.focus else { return }
      Task {
        // What takes focus may only just have been drawn.
        try? await Task.sleep(for: .seconds(MotionDuration.instant))
        move(to: focus)
      }
    }
  }

  private func move(to focus: FormFocus<Field>) {
    if case let .field(field) = focus, field.takesText {
      typing = field
    } else {
      typing = nil
    }
    reading = focus
  }
}

/// The fixes, when there are two or more, each a button to its field.
struct ErrorSummary<Field: FormFieldName>: View {
  let form: FormModel<Field>
  let kicker: CopyKey
  let reading: AccessibilityFocusState<FormFocus<Field>?>.Binding
  let show: (Field) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: Space.step2) {
      VStack(alignment: .leading, spacing: Space.step2) {
        MonoText(Forms(kicker.text), .extraSmall)
        Text(verbatim: CopyKey.form(.manyFixes).text(form.summary.count))
          .lettered(TypeStep.body, .ink)
      }
      .accessibilityElement(children: .combine)
      .accessibilityFocused(reading, equals: .summary)
      ForEach(form.summary, id: \.self) { field in
        Button { show(field) } label: {
          Text(verbatim: row(field))
            .underline()
            .lettered(TypeStep.body, .ink)
            .multilineTextAlignment(.leading)
            .frame(minHeight: Height.target)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
      }
    }
    .padding(Space.step4)
    .frame(maxWidth: .infinity, alignment: .leading)
    .overlay { Rectangle().strokeBorder(.role(.ink)).allowsHitTesting(false) }
  }

  /// The field, then what it needs.
  private func row(_ field: Field) -> String {
    [field.label, form.messages[field]].compactMap(\.self).joined(separator: " — ")
  }
}

private extension FormStatus {
  func sentence(after kicker: CopyKey) -> String {
    switch self {
    case .oneFieldNeedsAFix: "\(kicker.text). \(CopyKey.form(.oneFix).text)"
    case let .fieldsNeedAFix(count): "\(kicker.text). \(CopyKey.form(.manyFixes).text(count))"
    case let .failed(cause): "\(kicker.text). \(cause)"
    case let .succeeded(sentence): sentence
    }
  }
}
