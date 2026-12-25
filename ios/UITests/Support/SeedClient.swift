import Foundation

/// Makes a journey's own account, and the rows it starts from, through the
/// lane's seed server (`e2e/support/seed-server.ts`, design 387). It runs in
/// the test runner, not in the app. `ios/scripts/journeys` starts the server
/// and passes its address as `SEED_URL`.
struct SeedClient {
  /// The runner a journey signs in as. `token` is a real session's bearer.
  struct Account: Decodable {
    let email: String
    let password: String
    let userId: String
    /// Absent only on an account stopped at `noHandle`.
    let handle: String?
    let token: String
  }

  /// The step an account is left without, for a journey about that gate.
  enum StopAt: String, Encodable {
    case unconfirmed
    case noHandle = "no-handle"
  }

  /// One of a scenario's parameters.
  enum Parameter: Encodable {
    case text(String)
    case flag(Bool)

    func encode(to encoder: any Encoder) throws {
      var container = encoder.singleValueContainer()
      switch self {
      case let .text(value): try container.encode(value)
      case let .flag(value): try container.encode(value)
      }
    }
  }

  enum Failure: Error, CustomStringConvertible {
    case noServer
    case refused(path: String, status: Int, answer: String)

    var description: String {
      switch self {
      case .noServer:
        "SEED_URL is not set; run the journey with ios/scripts/journeys"
      case let .refused(path, status, answer):
        "the seed server answered \(path) with \(status): \(answer)"
      }
    }
  }

  private struct AccountRequest: Encodable {
    let journey: String
    let stopAt: StopAt?
  }

  private struct Seeded: Decodable {
    let ids: [String: String]
  }

  /// A dev server compiles a route's modules on its first request, and a
  /// scenario makes several.
  private static let timeout: TimeInterval = 90

  private let origin: URL

  init(environment: [String: String] = ProcessInfo.processInfo.environment) throws {
    guard let origin = environment["SEED_URL"].flatMap({ URL(string: $0) }) else {
      throw Failure.noServer
    }
    self.origin = origin
  }

  /// A new account. `journey` names it, in lower-case letters, digits and
  /// hyphens.
  func account(journey: String, stopAt: StopAt? = nil) async throws -> Account {
    try await post("accounts", AccountRequest(journey: journey, stopAt: stopAt))
  }

  /// Runs a scenario for `account`, and answers the ids of what it made.
  func seed(
    _ scenario: String,
    for account: Account,
    _ parameters: [String: Parameter] = [:]
  ) async throws -> [String: String] {
    var body = parameters
    body["userId"] = .text(account.userId)
    let seeded: Seeded = try await post("seed/\(scenario)", body)
    return seeded.ids
  }

  private func post<Answer: Decodable>(
    _ path: String,
    _ body: some Encodable
  ) async throws -> Answer {
    var request = URLRequest(url: origin.appending(path: path), timeoutInterval: Self.timeout)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "content-type")
    request.httpBody = try JSONEncoder().encode(body)
    let (data, response) = try await URLSession.shared.data(for: request)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    guard status == 200 else {
      throw Failure.refused(
        path: path, status: status, answer: String(bytes: data, encoding: .utf8) ?? "\(data.count) bytes"
      )
    }
    return try JSONDecoder().decode(Answer.self, from: data)
  }
}
