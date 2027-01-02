import CoreGraphics
@testable import DialedAPI
import DialedDomain
import DialedPlatform
import DialedTestSupport
import Foundation
import HTTPTypes
import Testing

private struct Broken: Error {}

/// Draws nothing: what it answers is the start of a JPEG, and some bytes to
/// know it by.
private struct Drawing: PhotoDecoder, BlurRenderer {
  static let jpeg = Data([0xFF, 0xD8, 0xFF, 0xDA]) + Data("picture".utf8)

  func pixels(of _: Data, longEdge _: Int) throws -> CGImage {
    throw Broken()
  }

  func jpeg(of _: CGImage, covering _: [BlurBlocks], quality _: Double) throws -> Data {
    Self.jpeg
  }
}

struct PhotoUploadTests {
  private let server = StubServer()

  private func client() async throws -> DialedClient {
    let sessions = SessionStore(keychain: MemoryKeychain())
    try await sessions.signIn(#require(SessionToken("bearer")))
    return try DialedClient(
      server: #require(URL(string: "https://api.test")), sessions: sessions, transport: server
    )
  }

  private func photo() async throws -> BlurredPhoto {
    guard case let .taken(card) = await FakeCamera(.photo).takePhoto() else { throw Broken() }
    let tools = PhotoTools(
      decoder: Drawing(), detector: FakeFaceDetector([]), renderer: Drawing(),
      telemetry: NoTelemetry()
    )
    return try await PhotoDraft.open(card, isBlurOn: true, with: tools).finished()
  }

  @Test func `a piece's photo is sent as a form, with its key`() async throws {
    server.answer = .init(
      status: 201,
      body: #"{"data":{"version":"1","photo":{"thumb":"/t","card":"/c","full":"/f"}}}"#,
      headers: ["Location": "/f"]
    )
    try await client().addPhoto(photo(), toPiece: "P1", key: "KEY")
    try expectSent(to: "/v1/closet/pieces/P1/photo")
  }

  @Test func `a piece's photo is taken off by the version that was seen`() async throws {
    server.answer = .init(status: 200, body: #"{"data":{"id":"P1"}}"#)
    try await client().removePhoto(ofPiece: "P1", version: "V1")
    #expect(server.requests.first?.method == .delete)
    #expect(server.requests.first?.path == "/v1/closet/pieces/P1/photo?v=V1")
  }

  @Test func `a kit's photo is sent the same way`() async throws {
    server.answer = .init(
      status: 201, body: #"{"data":{"id":"01J00000000000000000000000"}}"#,
      headers: ["Location": "/v1/kits/E1/photos/01J00000000000000000000000"]
    )
    try await client().addPhoto(photo(), toKit: "E1", key: "KEY")
    try expectSent(to: "/v1/kits/E1/photos")
  }

  @Test func `a refusal keeps its code`() async throws {
    server.answer = .init(
      status: 409, type: "application/problem+json",
      body: #"{"code":"PHOTOS_BEING_CHECKED","status":409,"title":"Wait"}"#
    )
    for send in [
      { try await client().addPhoto(photo(), toPiece: "P1", key: "KEY") },
      { try await client().addPhoto(photo(), toKit: "E1", key: "KEY") }
    ] {
      let failure = await #expect(throws: APIFailure.self) { try await send() }
      guard case let .refused(problem) = failure else {
        Issue.record("not refused: \(String(describing: failure))")
        continue
      }
      #expect(problem.code == .photosBeingChecked)
    }
  }

  private func expectSent(to path: String) throws {
    let request = try #require(server.requests.first)
    #expect(request.method == .post)
    #expect(request.path == path)
    #expect(try request.headerFields[#require(.init("Idempotency-Key"))] == "KEY")
    #expect(request.headerFields[.contentType]?.hasPrefix("multipart/form-data; boundary=") == true)
    let body = try #require(server.bodies.first)
    let words = String(bytes: body.filter { $0 < 0x80 }, encoding: .utf8)?.lowercased() ?? ""
    #expect(words.contains(#"name="photo""#))
    #expect(words.contains(#"filename="photo.jpg""#))
    #expect(words.contains("content-type: image/jpeg"), "the server refuses a file with no type")
    #expect(!words.contains("application/octet-stream"))
    #expect(body.range(of: Drawing.jpeg) != nil)
  }
}
