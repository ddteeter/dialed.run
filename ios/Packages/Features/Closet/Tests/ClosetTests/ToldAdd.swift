@testable import Closet
import DialedAPI
import DialedDomain
import Foundation
import Synchronization

/// Answers as told, and keeps what it was asked.
final class ToldAdd: AddPieceService {
  struct State {
    var start: Result<LinkRead, any Error> = .success(LinkRead(id: "R1", state: .filled))
    /// One for each ask, and the last again after that.
    var reads: [Result<LinkRead, any Error>] = []
    var add: Result<String, any Error> = .success("P9")
    var links: [String] = []
    var asked: [String] = []
    var added: [(NewPiece, String)] = []
    var during: (@Sendable () async -> Void)?
  }

  let state = Mutex(State())

  func tell(_ change: @Sendable (inout State) -> Void) {
    state.withLock { change(&$0) }
  }

  func startLinkRead(_ link: String) async throws -> LinkRead {
    await state.withLock(\.during)?()
    return try state.withLock { state in
      state.links.append(link)
      return state.start
    }.get()
  }

  func linkRead(_ id: String) async throws -> LinkRead {
    try state.withLock { state in
      state.asked.append(id)
      return state.reads.count > 1 ? state.reads.removeFirst() : state.reads.first ?? state.start
    }.get()
  }

  func addPiece(_ piece: NewPiece, key: String) async throws -> String {
    await state.withLock(\.during)?()
    return try state.withLock { state in
      state.added.append((piece, key))
      return state.add
    }.get()
  }
}

@MainActor
extension AddedPhoto {
  /// There is none, or it goes up at once.
  static let taken = AddedPhoto(along: { _ in true }, alone: { _ in true }, landed: {})
}

func refusedAdd(
  _ code: String, retryAfter: String? = nil, issues: [([String], String)] = []
) -> APIFailure {
  let listed = issues.map { path, code in
    let names = path.map { #""\#($0)""# }.joined(separator: ",")
    return #"{"path":[\#(names)],"code":"\#(code)"}"#
  }
  let body = #"{"code":"\#(code)","status":400,"title":"No","issues":[\#(listed.joined(separator: ","))]}"#
  return APIFailure(
    status: 400, contentType: "application/problem+json", retryAfter: retryAfter,
    body: Data(body.utf8)
  )
}
