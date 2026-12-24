#if DEBUG
  import Auth
  import DialedAPI
  import DialedClosetStore
  import DialedDomain
  import DialedMedia
  import DialedPlatform
  import Foundation
  import Gates
  import Synchronization
  import UIKit

  /// The server's part, played for one scenario.
  struct StubServices: AppServices {
    let scenario: StubScenario
    let sessions: SessionStore
    private let reads: Reads

    init(scenario: StubScenario, sessions: SessionStore) {
      self.scenario = scenario
      self.sessions = sessions
      reads = Reads()
    }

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
      if scenario == .signOutFails {
        throw APIFailure.locked
      }
      try await sessions.signOut()
    }

    func accountGate() async throws -> AccountGate {
      switch scenario {
      case .noUsername, .signOutFails: .needsHandle
      case .newTerms: .needsTerms
      case .leaving: .leaving
      default: .open
      }
    }

    func needsOnboarding() async throws -> Bool {
      scenario == .notSetUp
    }

    func oldestVersion() async throws -> String? {
      scenario == .tooOld ? "999.0.0" : nil
    }

    func runner() async throws -> String {
      "stub"
    }

    func closet() async throws -> [ClosetPiece] {
      let read = reads.add()
      switch scenario {
      case .closetComesBack where read == 1: throw APIFailure.unreachable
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
      if scenario == .closetComesBack, reads.count < 2 {
        throw APIFailure.unreachable
      }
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

  /// Counts the times the closet was asked for.
  private final class Reads: Sendable {
    private let value = Mutex(0)

    var count: Int {
      value.withLock(\.self)
    }

    func add() -> Int {
      value.withLock { value in
        value += 1
        return value
      }
    }
  }
#endif
