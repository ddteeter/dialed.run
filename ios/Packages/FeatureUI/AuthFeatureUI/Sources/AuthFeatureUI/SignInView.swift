public import Auth
public import SwiftUI
import DialedDesignCore
import DialedDesignSystem
import DialedDomain

/// Log in (iOS-2 item 1).
public struct SignInView: View {
  @Environment(\.dynamicTypeSize) private var size
  @State private var model: SignInModel

  /// It keeps the first model it is given for as long as it is on screen.
  public init(model: SignInModel) {
    _model = State(initialValue: model)
  }

  public var body: some View {
    Screen(.logIn, .signedOut) {
      Words(.auth(.promise), TypeStep.lead)
      Heading(.auth(.logIn), .screen)
      if model.isAccountClosed {
        ClosedAccount()
      }
      form
      newHere {
        Words(.auth(.newHere), .small)
        WebLink(.auth(.createAccount)) { model.page = .signUp }
      }
      WebLink(.auth(.privacyPolicy)) { model.page = .privacy }
    }
    .webPage($model.page) {}
  }

  /// One line, or two where the text is too large for the question and its
  /// link to share one.
  private var newHere: AnyLayout {
    size.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: Space.step2))
      : AnyLayout(HStackLayout(spacing: Space.step2))
  }

  private var form: some View {
    FormStack(
      $model.form, ButtonWords(.auth(.logIn), working: .auth(.loggingIn)), .ink,
      ifItFails: .auth(.notSignedIn), submit: submit
    ) { scope in
      FormField(.email, in: scope, text: $model.email)
        .textContentType(.username)
        .keyboardType(.emailAddress)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
      SecureFormField(.password, in: scope, text: $model.password)
        .textContentType(.password)
      WebLink(.auth(.forgot)) { model.page = .forgotPassword }
    }
  }

  private func submit() {
    Task { await model.submit() }
  }
}

/// The account was closed. Nothing here can be tried again.
private struct ClosedAccount: View {
  @Environment(\.announcer) private var announcer

  var body: some View {
    FailureBand(.auth(.closed), because: CopyKey.auth(.closedWhy).text) {
      Words(.auth(.closedReply), .small)
      Words(.auth(.closedAppeal), .small)
    }
    .onAppear { announcer.say(CopyKey.auth(.closed).text) }
  }
}
