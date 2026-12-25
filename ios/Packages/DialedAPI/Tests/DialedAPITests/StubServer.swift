import Foundation
import HTTPTypes
import OpenAPIRuntime
import Synchronization
import Testing

/// A server that gives one answer, or none.
final class StubServer: ClientTransport {
  struct Answer {
    var status = 200
    var type = "application/json"
    var body: String?
    var headers: [String: String] = [:]
    /// What ends the body partway, after what there is of it.
    var breaksOff: URLError?
  }

  private struct State {
    var answer: Answer?
    var failure: any Error = URLError(.notConnectedToInternet)
    var requests: [HTTPRequest] = []
    var during: (@Sendable () async -> Void)?
  }

  private let state = Mutex(State())

  var answer: Answer? {
    get { state.withLock(\.answer) }
    set { state.withLock { $0.answer = newValue } }
  }

  /// What is thrown where there is no answer.
  var failure: any Error {
    get { state.withLock(\.failure) }
    set { state.withLock { $0.failure = newValue } }
  }

  var requests: [HTTPRequest] {
    state.withLock(\.requests)
  }

  /// Does `work` after each request arrives, before its answer leaves.
  func during(_ work: @escaping @Sendable () async -> Void) {
    state.withLock { $0.during = work }
  }

  @concurrent func send(
    _ request: HTTPRequest, body _: HTTPBody?, baseURL _: URL, operationID _: String
  ) async throws -> (HTTPResponse, HTTPBody?) {
    let during = state.withLock { state in
      state.requests.append(request)
      return state.during
    }
    await during?()
    let answer = try state.withLock { state in
      guard let answer = state.answer else { throw state.failure }
      return answer
    }
    var response = HTTPResponse(status: .init(code: answer.status))
    response.headerFields[.contentType] = answer.type
    for (name, value) in answer.headers {
      try response.headerFields[#require(HTTPField.Name(name))] = value
    }
    guard let end = answer.breaksOff else {
      return (response, answer.body.map { HTTPBody($0) })
    }
    let start = ArraySlice((answer.body ?? "").utf8)
    let stream = AsyncThrowingStream<ArraySlice<UInt8>, any Error> { stream in
      stream.yield(start)
      stream.finish(throwing: end)
    }
    return (response, HTTPBody(stream, length: .unknown))
  }
}
