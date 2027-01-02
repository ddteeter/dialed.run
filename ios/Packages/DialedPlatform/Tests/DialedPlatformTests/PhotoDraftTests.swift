import CoreGraphics
import DialedDomain
@testable import DialedPlatform
import Foundation
import ImageIO
import Synchronization
import Testing

private struct Broken: Error {}

/// A decoder, a detector and a renderer that do what a test says.
private struct Lab: PhotoDecoder, FaceDetector, BlurRenderer {
  var decoded = Result<CGImage, any Error> { try blank(400, 300) }
  /// What each look at a part of the photo comes to.
  var look: @Sendable (PhotoRegion) throws -> [PhotoRegion] = { _ in [] }
  /// How many bytes of picture each quality comes to.
  var weigh: @Sendable (Double) -> Int = { _ in 10 }
  var drawn = Drawn()
  var telemetry: any Telemetry = NoTelemetry()

  var tools: PhotoTools {
    PhotoTools(decoder: self, detector: self, renderer: self, telemetry: telemetry)
  }

  func pixels(of file: Data, longEdge: Int) throws -> CGImage {
    #expect(file == Data("file".utf8))
    #expect(longEdge == PhotoLimits.longEdge)
    return try decoded.get()
  }

  func faces(in _: CGImage, on part: PhotoRegion) async throws -> [PhotoRegion] {
    try look(part)
  }

  func jpeg(of _: CGImage, covering blocks: [BlurBlocks], quality: Double) throws -> Data {
    drawn.add(blocks, quality)
    return Data([0xFF, 0xD8, 0xFF, 0xDA]) + Data(count: weigh(quality))
  }
}

/// What the renderer was asked for.
private final class Drawn: Sendable {
  private let coverings = Mutex<[[BlurBlocks]]>([])
  private let asked = Mutex<[Double]>([])

  var blocks: [[BlurBlocks]] {
    coverings.withLock { $0 }
  }

  var qualities: [Double] {
    asked.withLock { $0 }
  }

  func add(_ covered: [BlurBlocks], _ quality: Double) {
    coverings.withLock { $0.append(covered) }
    asked.withLock { $0.append(quality) }
  }
}

/// A black picture, as a portable graymap: a line of text, then a byte a pixel.
func blank(_ width: Int, _ height: Int) throws -> CGImage {
  let file = Data("P5 \(width) \(height) 255\n".utf8) + Data(count: width * height)
  let source = try #require(CGImageSourceCreateWithData(file as CFData, nil))
  return try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
}

struct PhotoDraftTests {
  private static let file = OriginalPhoto(file: Data("file".utf8))
  private static let face = PhotoRegion(left: 100, top: 100, width: 40, height: 40)

  private func open(
    _ lab: Lab, _ original: OriginalPhoto = file, isBlurOn: Bool = true
  ) async throws -> PhotoDraft {
    try await PhotoDraft.open(original, isBlurOn: isBlurOn, with: lab.tools)
  }

  @Test func `a face is covered before the runner does anything`() async throws {
    let lab = Lab(look: { _ in [Self.face] })
    let draft = try await open(lab)
    #expect(draft.search == .found(1))
    #expect(draft.marks.size == PhotoSize(width: 400, height: 300))
    let sent = try await draft.finished()
    #expect(sent.blur == .checked)
    let covered = BlurMarks(on: draft.marks.size, [BlurMark(Self.face, .detected)]).blocks
    #expect(covered.count == 1)
    #expect(lab.drawn.blocks == [covered])
  }

  @Test func `no face found is not the same as no look`() async throws {
    let none = try await open(Lab())
    #expect(none.search == .found(0))
    #expect(try await none.finished().blur == .checked)

    let failed = try await open(Lab(look: { _ in throw Broken() }))
    #expect(failed.search == .unavailable)
    #expect(failed.marks.marks.isEmpty)
    #expect(try await failed.finished().blur == .unchecked)
  }

  @Test func `a mark made by hand is covered though no one could look`() async throws {
    let lab = Lab(look: { _ in throw Broken() })
    var draft = try await open(lab)
    draft.marks.tap(left: 200, top: 150)
    #expect(try await draft.finished().blur == .unchecked)
    #expect(lab.drawn.blocks.first?.map(\.left) == [185])
  }

  @Test func `blur off is said, and covers nothing`() async throws {
    let lab = Lab(look: { _ in [Self.face] })
    var draft = try await open(lab, isBlurOn: false)
    #expect(draft.search == .found(1))
    #expect(try await draft.finished().blur == .off)
    draft.isBlurOn = true
    #expect(try await draft.finished().blur == .checked)
    #expect(lab.drawn.blocks.map(\.count) == [0, 1])
  }

  @Test func `blur off is said when no one could look, too`() async throws {
    let draft = try await open(Lab(look: { _ in throw Broken() }), isBlurOn: false)
    #expect(try await draft.finished().blur == .off)
  }

  @Test func `a camera's photo is not decoded again`() async throws {
    let lab = Lab(decoded: .failure(Broken()))
    let draft = try await open(lab, OriginalPhoto(pixels: blank(30, 50)))
    #expect(draft.marks.size == PhotoSize(width: 30, height: 50))
  }

  @Test func `a file that is no picture does not open`() async {
    await #expect(throws: PhotoFailure.unreadable) {
      try await open(Lab(decoded: .failure(PhotoFailure.unreadable)))
    }
  }

  @Test func `a photo over the longest edge does not open, either way up`() async throws {
    let edge = PhotoLimits.longEdge
    for (width, height) in [(edge + 1, 2), (2, edge + 1)] {
      let pixels = try blank(width, height)
      await #expect(throws: PhotoFailure.tooLarge) {
        try await open(Lab(), OriginalPhoto(pixels: pixels))
      }
    }
    _ = try await open(Lab(), OriginalPhoto(pixels: blank(edge, edge)))
  }

  @Test func `closing the screen stops the look`() async {
    await #expect(throws: CancellationError.self) {
      try await open(Lab(look: { _ in throw CancellationError() }))
    }
  }

  @Test func `a look nobody waits for is not begun`() async {
    let looks = Mutex(0)
    let lab = Lab(look: { _ in
      looks.withLock { $0 += 1 }
      return []
    })
    await withThrowingTaskGroup(of: Void.self) { group in
      group.cancelAll()
      group.addTask { _ = try await open(lab) }
      await #expect(throws: CancellationError.self) { try await group.next() }
    }
    #expect(looks.withLock(\.self) == 0)
  }

  @MainActor
  @Test func `a detector that fails because it was called off could still look`() async {
    let looking = Mutex<Task<PhotoDraft, any Error>?>(nil)
    let lab = Lab(look: { _ in
      looking.withLock { $0?.cancel() }
      throw Broken()
    })
    // It begins once this waits for it, and by then the look can call it off.
    let task = Task { try await open(lab) }
    looking.withLock { $0 = task }
    await #expect(throws: CancellationError.self) { try await task.value }
  }

  @Test func `a photo is kept as finely as fits, and may be exactly the most`() async throws {
    // Four bytes come before the weight.
    let most = PhotoLimits.maxBytes - 4
    let first = Lab(weigh: { _ in most })
    #expect(try await open(first).finished().jpeg.count == PhotoLimits.maxBytes)
    #expect(first.drawn.qualities == [0.92])

    let third = Lab(weigh: { $0 > 0.7 ? most + 1 : 10 })
    #expect(try await open(third).finished().jpeg.count == 14)
    #expect(third.drawn.qualities == [0.92, 0.8, 0.65])
  }

  @Test func `a photo that never fits is not sent`() async throws {
    let lab = Lab(weigh: { _ in PhotoLimits.maxBytes })
    let draft = try await open(lab)
    await #expect(throws: PhotoFailure.tooLarge) { try await draft.finished() }
    #expect(lab.drawn.qualities == PhotoDraft.qualities)
  }

  @Test func `a face cut by the edge of a tile is covered whole`() async throws {
    // Tiles begin at 0, 384 and 488 across, so one ends at 512. The face goes
    // from 460 to 560, and each look finds only the part it can see.
    let face = PhotoRegion(left: 460, top: 200, width: 100, height: 100)
    let lab = Lab(
      decoded: Result { try blank(1000, 500) },
      look: { part in
        guard part.width < 1000 else { return [] }
        let near = max(face.left, part.left)
        let far = min(face.left + face.width, part.left + part.width)
        return [PhotoRegion(left: near - part.left, top: face.top, width: far - near, height: face.height)]
      }
    )
    let draft = try await open(lab)
    #expect(draft.search == .found(1))
    #expect(draft.marks.marks == [BlurMark(face, .detected)])
    _ = try await draft.finished()
    let covered = try #require(lab.drawn.blocks.first?.first)
    #expect(covered.left <= 460 && covered.left + covered.width >= 560)
    #expect(covered.top <= 200 && covered.top + covered.height >= 300)
  }

  @Test func `a face found on a tile is placed on the photo`() async throws {
    let lab = Lab(
      decoded: Result { try blank(1000, 500) },
      look: { $0.left == 488 ? [PhotoRegion(left: 10, top: 20, width: 30, height: 40)] : [] }
    )
    let draft = try await open(lab)
    #expect(draft.marks.marks.map(\.region) == [PhotoRegion(left: 498, top: 20, width: 30, height: 40)])
  }

  @Test func `what was found before a look failed is still covered`() async throws {
    let lab = Lab(
      decoded: Result { try blank(1000, 500) },
      look: { part in
        guard part.width == 1000 else { throw Broken() }
        return [Self.face]
      }
    )
    let draft = try await open(lab)
    #expect(draft.search == .unavailable)
    #expect(draft.marks.marks == [BlurMark(Self.face, .detected)])
    #expect(try await draft.finished().blur == .unchecked)
  }
}
