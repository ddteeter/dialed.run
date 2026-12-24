import DialedPlatform
import Foundation
import HTTPTypes
import OpenAPIRuntime

/// What every call shares: it sends the session, keeps a token the server
/// swaps, and turns each refusal into an `APIFailure`. The calls themselves
/// then only read answers.
struct SessionMiddleware: ClientMiddleware {
  /// The operations that carry no session. The contract is held to this list.
  static let withoutSession: Set = [Operations.Meta.id, Operations.SignIn.id]
  /// A problem is a few hundred bytes. More than this is not one.
  private static let largestRefusal = 64 * 1024

  /// The session a sign-out tells the server about. It is no longer held.
  @TaskLocal static var ended: SessionToken?

  let sessions: SessionStore

  @concurrent func intercept(
    _ request: HTTPRequest,
    body: HTTPBody?,
    baseURL: URL,
    operationID: String,
    next: @concurrent @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
  ) async throws -> (HTTPResponse, HTTPBody?) {
    var request = request
    let sent = Self.withoutSession.contains(operationID) ? nil : try await token()
    if let sent {
      request.headerFields[.authorization] = "Bearer \(sent.bearer)"
    }
    let (response, answer) = try await next(request, body, baseURL)
    if response.status.code >= 400 {
      let failure = await Self.failure(response, answer)
      // Signing out ends the session here in any case.
      if let sent, failure.endsSession, operationID != Operations.SignOut.id {
        try await sessions.refused(sent)
      }
      throw failure
    }
    let swapped = response.headerFields.first { $0.name.canonicalName == "set-auth-token" }
    if let sent, let swapped = swapped.flatMap({ SessionToken($0.value) }) {
      try await sessions.replace(sent, with: swapped)
    }
    return (response, answer)
  }

  /// A Keychain that cannot be read yet is its own failure, never signed out.
  private func token() async throws -> SessionToken? {
    if let ended = Self.ended {
      return ended
    }
    do {
      return try await sessions.token()
    } catch {
      throw APIFailure.locked
    }
  }

  private static func failure(_ response: HTTPResponse, _ body: HTTPBody?) async -> APIFailure {
    var data = Data()
    if let body {
      data = await (try? Data(collecting: body, upTo: largestRefusal)) ?? Data()
    }
    return APIFailure(
      status: response.status.code,
      contentType: response.headerFields[.contentType],
      retryAfter: response.headerFields[.retryAfter],
      body: data
    )
  }
}
