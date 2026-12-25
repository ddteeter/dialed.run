#if DEBUG
  import DialedDesignCore
  import DialedDesignSystem
  import DialedDomain
  import SwiftUI

  /// One form with every kind of field, and a button for each way a submit can
  /// end. What VoiceOver would be told is drawn, since a test cannot hear it.
  struct FormSpecimen: View {
    private enum Field: String, FormFieldName {
      case email, password, color, note

      var label: String {
        rawValue.capitalized
      }

      var takesText: Bool {
        self != .color
      }
    }

    private enum Answer: String, CaseIterable {
      case oneFix = "One fix"
      case lastFix = "Last fix"
      case threeFixes = "Three fixes"
      case dropped = "Dropped"
      case saved = "Saved"
      case held = "Held"
    }

    @Environment(\.colorScheme) private var scheme
    @State private var form = FormModel<Field>()
    @State private var control = ControlModel()
    @State private var answer = Answer.saved
    @State private var submits = 0
    @State private var heard: [String] = []
    @State private var email = ""
    @State private var password = ""
    @State private var color: String?
    @State private var note = ""
    @State private var units = "Miles"
    @State private var isOn = false

    var body: some View {
      ScrollView {
        VStack(alignment: .leading, spacing: Space.step5) {
          answers
          sample
          settings
        }
        .padding(Space.step5)
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .ground(.page)
      .environment(\.announcer, StatusAnnouncer { heard.append(String($0.characters)) })
      // A test waits for the theme it asked for.
      .accessibilityIdentifier(scheme == .dark ? "form.dark" : "form.light")
    }

    private var answers: some View {
      VStack(alignment: .leading, spacing: Space.step2) {
        ForEach(Answer.allCases, id: \.self) { next in
          Button { answer = next } label: { Text(verbatim: next.rawValue).typeStep(.body) }
        }
        Text(verbatim: "Submits \(submits)").typeStep(.body)
        Text(verbatim: "Heard: \(heard.joined(separator: " | "))").typeStep(.body)
          .accessibilityIdentifier("form.heard")
      }
    }

    private var sample: some View {
      FormStack($form, ButtonWords(.action(.save), working: .action(.saving)), submit: submit) { scope in
        FormField(.email, in: scope, text: $email, hint: "Where we write to you.")
          .textInputAutocapitalization(.never)
        SecureFormField(.password, in: scope, text: $password)
        ChoiceChips(
          .color, in: scope,
          ["Black", "Navy", "Forest green", "Burgundy", "White"].map { Choice($0, Forms($0)) },
          picked: $color
        )
        FormField(.note, in: scope, text: $note)
      }
    }

    private var settings: some View {
      VStack(alignment: .leading, spacing: Space.step5) {
        Segmented(
          .shell(.placeholderTitle), ["Miles", "Kilometers"].map { Choice($0, Forms($0)) }, picked: $units
        )
        BrandToggle(.shell(.placeholderTitle), isOn: $isOn)
        ControlAction(control, ifItFails: .form(.nothingSaved), run: press) {
          SubmitButton(
            ButtonWords(.form(.hide), working: .form(.hide)), .secondary, isSending: control.isSending,
            action: press
          )
        }
      }
    }

    private func submit() {
      guard form.begin() else { return }
      submits += 1
      switch answer {
      case .oneFix: refuse([.email])
      case .lastFix: refuse([.note])
      case .threeFixes: refuse([.email, .color, .note])
      case .dropped: form.fail(saying: "Your connection dropped.")
      case .saved: form.succeed(saying: "Run logged.")
      case .held: break
      }
    }

    private func refuse(_ fields: [Field]) {
      form.refuse(
        fields.map { FormIssue(path: [$0.rawValue], code: "") }, otherwise: "Our end failed."
      ) { field, _ in "Check the \(field.rawValue)." }
    }

    private func press() {
      guard control.begin() else { return }
      control.fail(because: "Our end failed.")
    }
  }
#endif
