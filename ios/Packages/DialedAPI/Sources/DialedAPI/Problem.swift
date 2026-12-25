public import Foundation

/// The API's refusal, as `application/problem+json` carries it. Members this
/// build does not know are ignored.
public struct Problem: Error, Equatable, Sendable {
  /// One value of the request that could not be read: where it is, and why.
  public struct Issue: Equatable, Sendable, Decodable {
    public let path: [String]
    public let code: String
  }

  public let code: ProblemCode
  public let status: Int
  /// The server's own words, for a code this build has none for.
  public let title: String
  public let detail: String?
  public let issues: [Issue]
  /// How long to wait before asking again, where the server says.
  public internal(set) var retryAfter: Duration?
}

extension Problem: Decodable {
  private enum Key: String, CodingKey {
    case code, status, title, detail, issues
  }

  public init(from decoder: any Decoder) throws {
    let body = try decoder.container(keyedBy: Key.self)
    code = try ProblemCode(body.decode(String.self, forKey: .code))
    status = try body.decode(Int.self, forKey: .status)
    title = try body.decode(String.self, forKey: .title)
    detail = try body.decodeIfPresent(String.self, forKey: .detail)
    issues = try body.decodeIfPresent([Issue].self, forKey: .issues) ?? []
  }
}

/// Why a call gave no answer. Every call through this package throws one.
public enum APIFailure: Error, Equatable, Sendable {
  /// The server answered, and refused.
  case refused(Problem)
  /// It answered with something this build cannot read, such as a gateway's
  /// error page.
  case unreadable(status: Int)
  /// No answer came: no signal, or it took too long.
  case unreachable
  /// The phone has not been unlocked since it restarted, so the session cannot
  /// be read yet. Ask again later, and do not show sign-in.
  case locked

  /// Reads an answer that is not a success.
  public init(status: Int, contentType: String?, retryAfter: String? = nil, body: Data) {
    let isProblem = contentType?.hasPrefix("application/problem+json") ?? false
    var problem = isProblem ? try? JSONDecoder().decode(Problem.self, from: body) : nil
    problem?.retryAfter = retryAfter.flatMap { Int($0) }.map { .seconds($0) }
    self = problem.map(APIFailure.refused) ?? .unreadable(status: status)
  }

  /// Whether the server says the session sent is over. Its refusal of a
  /// sign-in's password is a 401 too, and ends nothing.
  public var endsSession: Bool {
    guard case let .refused(problem) = self else { return false }
    return problem.code == .authRequired
  }
}
