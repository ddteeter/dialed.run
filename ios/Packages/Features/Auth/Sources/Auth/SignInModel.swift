public import DialedAPI
public import DialedDesignCore
public import DialedDomain
public import Observation
import Foundation

/// What signs a runner in. The session is kept by whoever does it, and the
/// app's root shows what comes next.
public protocol SignInService: Sendable {
  /// Throws an `APIFailure`, or a `CancellationError`.
  func signIn(email: String, password: String) async throws -> Account
}

/// Log in (iOS-2 item 1). Every refusal is the server's: nothing is checked
/// here first, so the two cannot disagree.
@MainActor
@Observable
public final class SignInModel {
  public let screen = ScreenID.logIn
  public var form = FormModel<SignInField>()
  public var email = ""
  public var password = ""
  /// The password was right, and the account is closed. There is nothing to
  /// try again.
  public private(set) var isAccountClosed = false
  /// The page of the website that is open over this screen.
  public var page: WebPage?

  private let service: any SignInService

  public init(service: any SignInService) {
    self.service = service
  }

  public func submit() async {
    guard form.begin() else { return }
    isAccountClosed = false
    do {
      // The keyboard may leave a space after an address it filled in.
      let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
      _ = try await service.signIn(email: address, password: password)
      form.succeed(saying: CopyKey.auth(.signedIn).text)
    } catch let failure as APIFailure {
      show(failure)
    } catch {
      form.setAside()
    }
  }

  private func show(_ failure: APIFailure) {
    guard case let .refused(problem) = failure else {
      form.fail(saying: sentence(failure == .unreachable ? .connectionDropped : .ourEndFailed))
      return
    }
    switch problem.code {
    case .credentialsRefused:
      // The same whether or not the address has an account.
      refuse([FormIssue(path: [SignInField.password.rawValue], code: SignInField.wrong)])
    case .accountUnavailable:
      isAccountClosed = true
      form.setAside()
    case .invalidRequest:
      refuse(problem.issues.map { FormIssue(path: $0.path, code: $0.code) })
    case .rateLimited:
      form.fail(saying: sentence(.tooManyTries))
    default:
      form.fail(saying: sentence(.ourEndFailed))
    }
  }

  private func refuse(_ issues: [FormIssue]) {
    form.refuse(issues, otherwise: sentence(.ourEndFailed)) { field, code in field.fix(code) }
  }

  private func sentence(_ words: AuthCopy) -> String {
    CopyKey.auth(words).text
  }
}
