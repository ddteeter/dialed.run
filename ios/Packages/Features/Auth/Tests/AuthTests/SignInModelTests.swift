import Auth
import DialedAPI
import DialedDesignCore
import DialedDomain
import Foundation
import Synchronization
import Testing

/// Answers as told, and keeps what it was sent.
private final class ToldService: SignInService {
  private struct State {
    var failure: (any Error)?
    var sent: [[String]] = []
    var during: (@Sendable () async -> Void)?
  }

  private let state = Mutex(State())

  var sent: [[String]] {
    state.withLock(\.sent)
  }

  func fail(with failure: (any Error)?) {
    state.withLock { $0.failure = failure }
  }

  func during(_ work: @escaping @Sendable () async -> Void) {
    state.withLock { $0.during = work }
  }

  func signIn(email: String, password: String) async throws -> Account {
    let (failure, during) = state.withLock { state in
      state.sent.append([email, password])
      return (state.failure, state.during)
    }
    await during?()
    if let failure {
      throw failure
    }
    return Account(id: "u1", email: email, isEmailConfirmed: false)
  }
}

private func refused(_ code: String, issues: String = "[]") -> APIFailure {
  let body = #"{"code":"\#(code)","status":400,"title":"No","issues":\#(issues)}"#
  return APIFailure(status: 400, contentType: "application/problem+json", body: Data(body.utf8))
}

@MainActor
struct SignInModelTests {
  private let service = ToldService()
  private let model: SignInModel

  init() {
    model = SignInModel(service: service)
    model.email = "dana@example.com "
    model.password = " secret "
  }

  private func submit(_ failure: any Error) async {
    service.fail(with: failure)
    await model.submit()
  }

  @Test func `it sends the address without its spaces, and the password as typed`() async {
    #expect(model.screen == .logIn)
    #expect(model.page == nil)
    await model.submit()
    #expect(service.sent == [["dana@example.com", " secret "]])
    #expect(model.form.landing?.status == .succeeded("Signed in."))
  }

  @Test func `a second press while it is on its way sends nothing`() async {
    let model = model
    service.during { await model.submit() }
    await model.submit()
    #expect(service.sent.count == 1)
  }

  @Test func `a wrong password is said under the password`() async {
    await submit(refused("CREDENTIALS_REFUSED"))
    #expect(model.form.messages == [.password: "That password doesn't match this email."])
    #expect(model.form.landing?.focus == .field(.password))
    #expect(model.password == " secret ")
  }

  @Test(arguments: [
    ("email", "too_small", "Enter your email address."),
    ("email", "invalid_format", "That does not look like an email address."),
    ("password", "too_small", "Enter your password."),
    ("password", "too_big", "Use at most 128 characters.")
  ])
  func `a value the server refused has the website's words`(
    field: String, code: String, words: String
  ) async throws {
    await submit(refused("INVALID_REQUEST", issues: #"[{"path":["\#(field)"],"code":"\#(code)"}]"#))
    #expect(try model.form.messages == [#require(SignInField(rawValue: field)): words])
  }

  @Test func `two blank fields are both marked, by name`() async {
    let issues = #"[{"path":["email"],"code":"too_small"},{"path":["password"],"code":"too_small"}]"#
    await submit(refused("INVALID_REQUEST", issues: issues))
    #expect(model.form.summary.map(\.label) == ["Email", "Password"])
  }

  @Test(arguments: [
    (refused("RATE_LIMITED"), "Too many tries. Wait a minute, then try again."),
    (.unreachable, "Your connection dropped."),
    (.unreadable(status: 502), "Our end failed. Try again in a moment."),
    (.locked, "Our end failed. Try again in a moment."),
    (refused("INTERNAL"), "Our end failed. Try again in a moment."),
    (refused("INVALID_REQUEST"), "Our end failed. Try again in a moment.")
  ])
  func `a failure no field is to blame for says why`(failure: APIFailure, words: String) async {
    await submit(failure)
    #expect(model.form.failure == words)
    #expect(model.form.messages.isEmpty)
    #expect(!model.isAccountClosed)
  }

  @Test func `a closed account is a notice, gone at the next try`() async {
    await submit(refused("ACCOUNT_UNAVAILABLE"))
    #expect(model.isAccountClosed)
    #expect(model.form.failure == nil)
    #expect(!model.form.isSending)
    await submit(APIFailure.unreachable)
    #expect(!model.isAccountClosed)
  }

  @Test func `a cancelled try says nothing, and the form can be sent again`() async {
    await submit(CancellationError())
    #expect(model.form.landing == nil)
    #expect(!model.form.isSending)
  }
}
