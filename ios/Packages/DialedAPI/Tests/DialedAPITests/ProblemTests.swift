@testable import DialedAPI
import Foundation
import Testing

/// How a refusal reads (PLAT-13).
struct ProblemTests {
  private static let json = "application/problem+json; charset=utf-8"

  private func failure(_ body: String, contentType: String? = json) -> APIFailure {
    APIFailure(status: 400, contentType: contentType, body: Data(body.utf8))
  }

  @Test func `every code named here is one the API lists`() throws {
    let root = URL(filePath: #filePath).pathComponents.prefix { $0 != "ios" }
    let file = URL(filePath: root.joined(separator: "/")).appending(path: "openapi/v1.json")
    let document = try JSONDecoder().decode(Document.self, from: Data(contentsOf: file))
    let listed = document.components.schemas.problem.properties.code.anyOf.compactMap(\.enum)
    #expect(try Set(ProblemCode.known.keys).subtracting(#require(listed.first)) == [])
    #expect(Set(ProblemCode.known.values).count == ProblemCode.known.count)
  }

  @Test func `a refusal is read whole`() {
    let body = """
    {"type": "https://api.dialed.run/problems/invalid-request", "title": "No.", "status": 400,
     "code": "INVALID_REQUEST", "detail": "Look again.", "issues": [{"path": ["email"], "code": "custom"}]}
    """
    #expect(failure(body) == .refused(Problem(
      code: .invalidRequest, status: 400, title: "No.", detail: "Look again.",
      issues: [Problem.Issue(path: ["email"], code: "custom")]
    )))
  }

  @Test func `a code and a member from a later server are read`() {
    let body = #"{"title": "No.", "status": 409, "code": "KIT_FULL", "limit": 12}"#
    #expect(failure(body) == .refused(Problem(
      code: .other("KIT_FULL"), status: 409, title: "No.", detail: nil, issues: []
    )))
  }

  @Test(arguments: ["text/html", "application/json", nil])
  func `an answer that is not a problem is unreadable`(contentType: String?) {
    let body = #"{"title": "No.", "status": 400, "code": "FORBIDDEN"}"#
    #expect(failure(body, contentType: contentType) == .unreadable(status: 400))
  }

  @Test func `a problem that lacks its code is unreadable`() {
    #expect(failure(#"{"title": "No.", "status": 400}"#) == .unreadable(status: 400))
  }

  @Test(arguments: [
    ("AUTH_REQUIRED", true), ("CREDENTIALS_REFUSED", false), ("ACCOUNT_LEAVING", false), ("NEW_CODE", false)
  ])
  func `only the session's own refusal ends it`(code: String, ends: Bool) {
    #expect(failure(#"{"title": "No.", "status": 401, "code": "\#(code)"}"#).endsSession == ends)
  }

  @Test(arguments: [("30", Duration.seconds(30)), ("Tue, 22 Dec 2026 12:00:00 GMT", nil), (nil, nil)])
  func `a refusal says how long to wait, in seconds`(header: String?, wait: Duration?) {
    let body = Data(#"{"title": "No.", "status": 429, "code": "RATE_LIMITED"}"#.utf8)
    let failure = APIFailure(status: 429, contentType: Self.json, retryAfter: header, body: body)
    guard case let .refused(problem) = failure else {
      Issue.record("not refused: \(failure)")
      return
    }
    #expect(problem.retryAfter == wait)
  }

  @Test func `no answer ends no session`() {
    #expect(!APIFailure.unreachable.endsSession)
    #expect(!APIFailure.unreadable(status: 401).endsSession)
  }
}

private struct Document: Decodable {
  struct Components: Decodable { let schemas: Schemas }
  struct ProblemSchema: Decodable { let properties: Properties }
  struct Properties: Decodable { let code: Code }
  struct Code: Decodable { let anyOf: [Choice] }
  struct Choice: Decodable { let `enum`: [String]? }

  let components: Components
}

private struct Schemas: Decodable {
  enum CodingKeys: String, CodingKey { case problem = "Problem" }

  let problem: Document.ProblemSchema
}
