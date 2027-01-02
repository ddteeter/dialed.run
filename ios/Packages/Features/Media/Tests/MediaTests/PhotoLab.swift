import CoreGraphics
import DialedAPI
import DialedDomain
import DialedOutbox
import DialedPlatform
import DialedTestSupport
import Foundation
import Synchronization

struct Broken: Error {}

/// A detector and a renderer that do what a test says. What it draws says how
/// many places were covered: that many bytes follow the picture's start.
final class PhotoLab: PhotoDecoder, FaceDetector, BlurRenderer {
  struct State {
    /// Nothing where the phone cannot look.
    var faces: [PhotoRegion]? = []
    var canDraw = true
    var drawn = 0
    /// Runs once, while the next picture is being drawn.
    var during: (@Sendable () -> Void)?
  }

  /// A JPEG's first bytes, then the head of an empty scan.
  static let start = Data([0xFF, 0xD8, 0xFF, 0xDA, 0x00, 0x02])

  let state = Mutex(State())
  let telemetry = MarkedTelemetry()

  var tools: PhotoTools {
    PhotoTools(decoder: self, detector: self, renderer: self, telemetry: telemetry)
  }

  func tell(_ change: @Sendable (inout State) -> Void) {
    state.withLock { change(&$0) }
  }

  func pixels(of _: Data, longEdge _: Int) throws -> CGImage {
    throw Broken()
  }

  func faces(in _: CGImage, on _: PhotoRegion) async throws -> [PhotoRegion] {
    guard let faces = state.withLock(\.faces) else { throw Broken() }
    return faces
  }

  func jpeg(of _: CGImage, covering blocks: [BlurBlocks], quality _: Double) throws -> Data {
    let during = state.withLock { state in
      state.drawn += 1
      defer { state.during = nil }
      return state.during
    }
    during?()
    guard state.withLock(\.canDraw) else { throw Broken() }
    return Self.start + Data(count: blocks.count)
  }

  /// The test card, which is 240 by 320.
  static func card() async throws -> OriginalPhoto {
    guard case let .taken(photo) = await FakeCamera(.photo).takePhoto() else { throw Broken() }
    return photo
  }

  /// A photo that may be sent, with as many places covered as `spots`.
  func blurred(_ spots: Int = 0) async throws -> BlurredPhoto {
    var draft = try await PhotoDraft.open(Self.card(), isBlurOn: true, with: tools)
    for spot in 0 ..< spots {
      draft.marks.tap(left: 20, top: 20 + Double(spot) * 40)
    }
    return try await draft.finished()
  }
}

extension BlurredPhoto {
  /// How many places are covered on a photo the lab drew.
  var covered: Int {
    jpeg.count - PhotoLab.start.count
  }
}

final class ToldPreference: BlurPreference {
  private let isOn: Mutex<Bool>

  init(isOn: Bool = true) {
    self.isOn = Mutex(isOn)
  }

  func isBlurOn() -> Bool {
    isOn.withLock(\.self)
  }

  func remember(isBlurOn: Bool) {
    isOn.withLock { $0 = isBlurOn }
  }
}

func refused(_ code: String, retryAfter: String? = nil) -> APIFailure {
  APIFailure(
    status: 400, contentType: "application/problem+json", retryAfter: retryAfter,
    body: Data(#"{"code":"\#(code)","status":400,"title":"No"}"#.utf8)
  )
}
