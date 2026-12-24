public import DialedPlatform
public import Foundation
import HTTPTypes
import OpenAPIRuntime
import OpenAPIURLSession

/// The API, as the app calls it. Every call throws an `APIFailure`, or a
/// `CancellationError` when its task was cancelled.
public struct DialedClient: Sendable {
  /// The contract's own limit, in bytes.
  private static let largestPhoto = 10_485_760

  /// Where the contract says the API is.
  public static let contractServer = try? Servers.Server1.url()

  private let sessions: SessionStore
  let api: Client

  /// Talks to `server` with the session `sessions` holds.
  public init(server: URL, sessions: SessionStore) {
    // No cookies, since the session is the token alone, and no cache, which
    // could show one account's answer to the next.
    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil
    configuration.httpCookieStorage = nil
    configuration.timeoutIntervalForRequest = 20
    self.init(
      server: server, sessions: sessions,
      transport: URLSessionTransport(
        configuration: .init(session: URLSession(configuration: configuration))
      )
    )
  }

  init(server: URL, sessions: SessionStore, transport: any ClientTransport) {
    self.sessions = sessions
    api = Client(
      serverURL: server, configuration: Configuration(dateTranscoder: ServerDates()),
      transport: transport,
      middlewares: [SessionMiddleware(sessions: sessions)]
    )
  }

  /// Signs in and keeps the session.
  public func signIn(email: String, password: String) async throws -> Account {
    let (answer, token) = try await answered {
      let sent = try await api.signIn(body: .json(.init(email: email, password: password))).ok
      return try (sent.body.json.user, sent.headers.setAuthToken)
    }
    guard let token = SessionToken(token) else {
      throw APIFailure.unreadable(status: 200)
    }
    try await kept { try await sessions.signIn(token) }
    return Account(
      id: answer.id, email: answer.email, isEmailConfirmed: answer.emailConfirmed
    )
  }

  /// Ends the session here at once, then tells the server. What it says
  /// changes nothing: with no signal the session stays open there until it
  /// runs out.
  public func signOut() async throws {
    guard let ended = try await kept({ try await sessions.signOut() }) else { return }
    _ = try? await SessionMiddleware.$ended.withValue(ended) { try await api.signOut() }
  }

  /// Who the session belongs to, asked of the server.
  public func account() async throws -> Account {
    let user = try await answered { try await api.session().ok.body.json.user }
    return Account(id: user.id, email: user.email, isEmailConfirmed: user.emailConfirmed)
  }

  /// The bytes of a piece's photo, a WebP. `version` is the one the piece
  /// names, so that a changed photo has a new address.
  public func closetPhoto(
    of pieceID: String, _ size: PhotoSize, version: String?
  ) async throws -> Data {
    try await answered {
      let photo = try await api.closetPhoto(
        path: .init(pieceId: pieceID, size: size.sent), query: .init(v: version)
      )
      return try await Data(collecting: photo.ok.body.imageWebp, upTo: Self.largestPhoto)
    }
  }

  /// Runs a call, and gives its failure as one of ours. The client's own error
  /// carries the whole request, a password or a token in it, so it never
  /// leaves here.
  func answered<Answer>(_ call: () async throws -> Answer) async throws -> Answer {
    do {
      return try await call()
    } catch {
      throw Self.failure(error)
    }
  }

  /// Runs a change to the session. The Keychain refuses one only while the
  /// phone is locked.
  private func kept<Answer>(_ change: () async throws -> Answer) async throws -> Answer {
    do {
      return try await change()
    } catch {
      throw APIFailure.locked
    }
  }

  static func failure(_ error: any Error) -> any Error {
    let failed = error as? ClientError
    let cause = failed?.underlyingError ?? error
    if let failure = cause as? APIFailure {
      return failure
    }
    if cause is CancellationError || (cause as? URLError)?.code == .cancelled {
      return CancellationError()
    }
    // A long answer can also stop halfway.
    if cause is URLError || (failed != nil && failed?.response == nil) {
      return APIFailure.unreachable
    }
    // With no status here, the answer was a success the contract does not list.
    return APIFailure.unreadable(status: failed?.response?.status.code ?? 200)
  }
}

private extension PhotoSize {
  var sent: Operations.ClosetPhoto.Input.Path.SizePayload {
    switch self {
    case .thumb: .thumb
    case .card: .card
    case .full: .full
    }
  }
}
