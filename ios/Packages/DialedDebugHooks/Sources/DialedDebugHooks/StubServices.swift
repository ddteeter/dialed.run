#if DEBUG
  import Auth
  import DialedAPI
  import DialedClosetStore
  import DialedDomain
  import DialedMedia
  import DialedPlatform
  import Foundation
  import Gates
  import UIKit

  /// The server's part, played for one scenario.
  struct StubServices: AppServices {
    let scenario: StubScenario
    let sessions: SessionStore

    func signIn(email: String, password: String) async throws -> Account {
      switch scenario {
      case .wrongPassword: throw refusal("CREDENTIALS_REFUSED")
      case .accountClosed: throw refusal("ACCOUNT_UNAVAILABLE")
      case .signInOffline: throw APIFailure.unreachable
      default: break
      }
      let blanks = [("email", email), ("password", password)].filter(\.1.isEmpty)
      if !blanks.isEmpty {
        throw refusal("INVALID_REQUEST", blank: blanks.map(\.0))
      }
      if let token = SessionToken("stub") {
        try await sessions.signIn(token)
      }
      return Account(id: "stub", email: email, isEmailConfirmed: false)
    }

    func signOut() async throws {
      try await sessions.signOut()
    }

    func accountGate() async throws -> AccountGate {
      switch scenario {
      case .noUsername: .needsHandle
      case .newTerms: .needsTerms
      case .leaving: .leaving
      default: .open
      }
    }

    func needsOnboarding() async throws -> Bool {
      scenario == .notSetUp
    }

    func closet() async throws -> [ClosetPiece] {
      switch scenario {
      case .closetLoading: try await Task.sleep(for: .seconds(600))
      case .closetOffTheShelf, .closetOffline: throw APIFailure.unreachable
      default: break
      }
      return scenario.pieces
    }

    func units() async throws -> Units {
      StubScenario.units
    }

    func bytes(of _: PhotoAddress) async throws -> Data {
      let square = CGRect(x: 0, y: 0, width: 200, height: 200)
      return UIGraphicsImageRenderer(size: square.size).pngData { context in
        UIColor.systemTeal.setFill()
        context.fill(square)
      }
    }

    private func refusal(_ code: String, blank fields: [String] = []) -> APIFailure {
      let issues = fields.map { #"{"path":["\#($0)"],"code":"too_small"}"# }
      let body = #"""
      {"code":"\#(code)","status":400,"title":"No","issues":[\#(issues.joined(separator: ","))]}
      """#
      return APIFailure(
        status: 400, contentType: "application/problem+json", body: Data(body.utf8)
      )
    }
  }
#endif
