#if DEBUG
  import Auth
  import Closet
  import DialedAPI
  import DialedClosetStore
  import DialedDomain
  import DialedMedia
  import DialedPlatform
  import Feed
  import Foundation
  import Gates
  import Synchronization

  /// The server's part, played for one scenario.
  struct StubServices: AppServices {
    let scenario: StubScenario
    let sessions: SessionStore
    private let reads = Asks()
    private let feedReads = Asks()
    /// The tries to add a piece, and the times the gate was asked after one.
    let adds = Asks()
    /// The tries to send a photo.
    let sends = Asks()
    /// The tries to remove one.
    let removals = Asks()
    private let gates = Asks()

    init(scenario: StubScenario, sessions: SessionStore) {
      self.scenario = scenario
      self.sessions = sessions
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
      let account = Account(id: "stub", email: email, isEmailConfirmed: false)
      if let token = SessionToken("stub") {
        try await sessions.signIn(token, as: account)
      }
      return account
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
      case .linkNewTerms: adds.count > 0 && gates.add() == 1 ? .needsTerms : .open
      case .logPhotoNewTerms: sends.count > 0 && gates.add() == 1 ? .needsTerms : .open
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
      case .closetComesBack where read == 1, .closetOfflineThenSlow where read == 1:
        throw APIFailure.unreachable
      case .closetLoading, .closetOfflineThenSlow: try await Task.sleep(for: .seconds(600))
      case .closetOffTheShelf, .closetOffline: throw APIFailure.unreachable
      default: break
      }
      return scenario.pieces
    }

    func feed(after cursor: String?) async throws -> FeedPage {
      defer {
        if cursor == nil {
          TestSignal.feedWasRead()
        }
      }
      return try await page(after: cursor)
    }

    private func page(after cursor: String?) async throws -> FeedPage {
      switch scenario {
      case .feedLoading: try await Task.sleep(for: .seconds(600))
      case .feedOffline: throw APIFailure.unreachable
      case .feedNoMore where cursor != nil: throw APIFailure.unreachable
      case .feedNoMoreLate where cursor != nil:
        try await Task.sleep(for: .seconds(8))
        throw APIFailure.unreachable
      default: break
      }
      if cursor == nil {
        let read = feedReads.add()
        let isDown = switch scenario {
        case .feedDrops: read == 2
        case .feedLong: read.isMultiple(of: 2)
        default: false
        }
        if isDown {
          throw APIFailure.unreachable
        }
      }
      return scenario.feed(after: cursor, read: feedReads.count, at: .now)
    }

    func entry(_ id: String) async throws -> Entry {
      try scenario.entry(id, at: .now)
    }

    func feedPlace() async throws -> FeedPlace {
      switch scenario {
      case .conditionsLoading: try await Task.sleep(for: .seconds(600))
      case .conditionsOffline: throw APIFailure.unreachable
      default: break
      }
      return scenario.place
    }

    func wornNow(at _: Spot) async throws -> WornNow? {
      scenario.worn
    }

    func savedWornNow() async throws -> WornNow? {
      scenario == .feedFull ? StubScenario.matched(days: 3) : nil
    }

    func units() async throws -> Units {
      StubScenario.units
    }

    func piece(_ id: String) async throws -> PieceDetail {
      let pieces = [changedPiece].compactMap(\.self) + scenario.pieces
      guard let piece = pieces.first(where: { $0.id == id }) else {
        throw refusal("NOT_FOUND")
      }
      return try await scenario.detail(of: piece)
    }

    func bytes(of _: PhotoAddress) async throws -> Data {
      let isDown = switch scenario {
      case .closetComesBack: reads.count < 2
      case .feedGrows: feedReads.count == 1
      default: false
      }
      if isDown {
        throw APIFailure.unreachable
      }
      return StubPicture.file(width: 200, height: 200)
    }

    func refusal(
      _ code: String, blank fields: [String] = [], retryAfter: String? = nil
    ) -> APIFailure {
      let issues = fields.map { #"{"path":["\#($0)"],"code":"too_small"}"# }
      let body = #"""
      {"code":"\#(code)","status":400,"title":"No","issues":[\#(issues.joined(separator: ","))]}
      """#
      return APIFailure(
        status: 400, contentType: "application/problem+json", retryAfter: retryAfter,
        body: Data(body.utf8)
      )
    }
  }

  /// Counts the times something was asked for.
  final class Asks: Sendable {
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
