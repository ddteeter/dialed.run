public import DialedDesignCore
public import SwiftUI
import DialedDomain

/// A line of text in a form: its label, its box, and its hint or its message.
public struct FormField<Field: FormFieldName>: View {
  private let scope: FormScope<Field>
  private let field: Field
  private let hint: String?
  @Binding private var text: String

  public init(
    _ field: Field, in scope: FormScope<Field>, text: Binding<String>, hint: String? = nil
  ) {
    self.field = field
    self.scope = scope
    self.hint = hint
    _text = text
  }

  public var body: some View {
    FieldFrame(field: field, scope: scope, hint: hint) {
      Drafted(field: field, scope: scope, text: $text) { TextField(text: $0) { EmptyView() } }
        .modifier(Typed(field: field, scope: scope, hint: hint))
    }
  }
}

/// A password. Show sits in the box, and is named with the field it shows.
public struct SecureFormField<Field: FormFieldName>: View {
  @State private var isShown = false
  private let scope: FormScope<Field>
  private let field: Field
  private let hint: String?
  @Binding private var text: String

  public init(
    _ field: Field, in scope: FormScope<Field>, text: Binding<String>, hint: String? = nil
  ) {
    self.field = field
    self.scope = scope
    self.hint = hint
    _text = text
  }

  public var body: some View {
    FieldFrame(field: field, scope: scope, hint: hint) {
      Drafted(field: field, scope: scope, text: $text, input: input)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .modifier(Typed(field: field, scope: scope, hint: hint))
      Button { isShown.toggle() } label: {
        Text(verbatim: (isShown ? CopyKey.form(.hide) : .form(.show)).text)
          .lettered(TypeStep.small, .ink, .semibold)
          .frame(minWidth: Height.target, minHeight: Height.target)
          .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityHint(field.label)
    }
  }

  @ViewBuilder private func input(_ value: Binding<String>) -> some View {
    if isShown {
      TextField(text: value) { EmptyView() }
    } else {
      SecureField(text: value) { EmptyView() }
    }
  }
}

/// What the box shows. A field draws a letter before its form can refuse it,
/// and draws again only when its text changes, so the letter goes into a draft
/// that is then put back.
private struct Drafted<Field: FormFieldName, Input: View>: View {
  @State private var draft: String
  @Binding private var text: String
  private let field: Field
  private let scope: FormScope<Field>
  private let input: (Binding<String>) -> Input

  init(
    field: Field, scope: FormScope<Field>, text: Binding<String>,
    @ViewBuilder input: @escaping (Binding<String>) -> Input
  ) {
    self.field = field
    self.scope = scope
    self.input = input
    _text = text
    _draft = State(initialValue: text.wrappedValue)
  }

  var body: some View {
    let kept = scope.editing(field, $text)
    input(
      Binding {
        draft
      } set: { typed in
        draft = typed
        kept.wrappedValue = typed
      }
    )
    .onChange(of: draft) { draft = text }
    .onChange(of: text) { draft = text }
  }
}

/// What every typed field does: it is named by its label, says its message,
/// and Return goes on to the next field or sends the form.
private struct Typed<Field: FormFieldName>: ViewModifier {
  let field: Field
  let scope: FormScope<Field>
  let hint: String?

  func body(content: Content) -> some View {
    content
      .lettered(TypeStep.field, .ink)
      .focused(scope.typing, equals: field)
      .submitLabel(field.next == nil ? .go : .next)
      .onSubmit {
        if let next = field.next {
          scope.typing.wrappedValue = next
        } else {
          scope.submit()
        }
      }
      .accessibilityLabel(field.label)
      .accessibilityHint(scope.form.messages[field] ?? hint ?? "")
      .accessibilityFocused(scope.reading, equals: .field(field))
      // The field is as tall as its text; the box is what is aimed at.
      .frame(minHeight: Height.field)
      .contentShape(.accessibility, .rect)
  }
}

/// A field's label over its box, and its hint or its message under it.
private struct FieldFrame<Field: FormFieldName, Input: View>: View {
  let field: Field
  let scope: FormScope<Field>
  let hint: String?
  @ViewBuilder let input: Input

  var body: some View {
    VStack(alignment: .leading, spacing: Space.step2) {
      // Said by the input, which it names.
      FieldCaption(label: field.label).accessibilityHidden(true)
      HStack(spacing: Space.step3) { input }
        .padding(.horizontal, Space.step4)
        .frame(maxWidth: .infinity, minHeight: Height.field)
        .background {
          box.fill(.role(.panel))
            .onTapGesture { scope.typing.wrappedValue = field }
            .accessibilityHidden(true)
        }
        .overlay { edge }
      FieldFooter(message: scope.form.messages[field], hint: hint)
    }
  }

  private var box: RoundedRectangle {
    RoundedRectangle(cornerRadius: Radius.field)
  }

  @ViewBuilder private var edge: some View {
    if scope.form.messages[field] == nil {
      ControlEdge(shape: box)
    } else {
      // Weight is the mark. It is drawn inwards, so the box does not grow.
      box.strokeBorder(.role(.ink), lineWidth: 2).allowsHitTesting(false)
    }
  }
}

struct FieldCaption: View {
  let label: String

  var body: some View {
    MonoText(Forms(label), .small, in: Role.label)
  }
}

/// A field's message, or its hint where nothing is wrong.
struct FieldFooter: View {
  let message: String?
  let hint: String?

  var body: some View {
    if let message {
      FieldMessage(message)
    } else if let hint {
      // The input says it.
      Text(verbatim: hint).lettered(TypeStep.micro, .muted).accessibilityHidden(true)
    }
  }
}

/// The sentence under a field that needs a fix. It is marked by its band,
/// never by a colour in the words.
public struct FieldMessage: View {
  private let message: String

  public init(_ message: String) {
    self.message = message
  }

  public var body: some View {
    Text(verbatim: message)
      .lettered(TypeStep.small, Role.accentInk)
      .padding(.horizontal, Space.step3)
      .padding(.vertical, Space.step2)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(.role(Role.failure))
  }
}
