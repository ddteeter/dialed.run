public import DialedDomain
import CoreGraphics
import Foundation

/// A photo that is open: its faces found, and what is covered still the
/// runner's to change. The original is held here, in memory, and `finished`
/// is the only way out.
public struct PhotoDraft: Sendable {
  /// What the look for faces came to. Finding none and not being able to look
  /// are different things to tell a runner.
  public enum Search: Hashable, Sendable {
    case found(Int)
    case unavailable
  }

  public let search: Search
  public var marks: BlurMarks
  /// Off is the runner's choice, for this photo.
  public var isBlurOn: Bool

  private let pixels: CGImage
  private let tools: PhotoTools

  /// Reads the photo and looks for faces. A look that fails does not stop the
  /// photo: what was found before it is covered, and the runner can cover the
  /// rest by hand.
  @concurrent
  public static func open(
    _ original: OriginalPhoto, isBlurOn: Bool, with tools: PhotoTools
  ) async throws -> PhotoDraft {
    try await tools.privately { try await look(at: original, isBlurOn: isBlurOn, with: tools) }
  }

  private static func look(
    at original: OriginalPhoto, isBlurOn: Bool, with tools: PhotoTools
  ) async throws -> PhotoDraft {
    let pixels = switch original.contents {
    case let .file(file): try tools.decoder.pixels(of: file, longEdge: PhotoLimits.longEdge)
    case let .pixels(pixels): pixels
    }
    guard max(pixels.width, pixels.height) <= PhotoLimits.longEdge else { throw PhotoFailure.tooLarge }
    let size = PhotoSize(width: pixels.width, height: pixels.height)
    var found: [PhotoRegion] = []
    var hasLooked = true
    for part in FaceLook.parts(of: size) where hasLooked {
      // Nobody waits for the rest of a look that was called off.
      try Task.checkCancellation()
      do {
        found += try await tools.detector.faces(in: pixels, on: part).map { $0.moved(from: part) }
      } catch let cancelled as CancellationError {
        throw cancelled
      } catch {
        // A detector may say in its own way that it was called off.
        try Task.checkCancellation()
        hasLooked = false
      }
    }
    let faces = FaceLook.faces(found)
    return PhotoDraft(
      search: hasLooked ? .found(faces.count) : .unavailable,
      marks: BlurMarks(on: size, faces.map { BlurMark($0, .detected) }),
      isBlurOn: isBlurOn, pixels: pixels, tools: tools
    )
  }

  /// How finely the JPEG is kept: the web's quality first, then less until it
  /// is small enough to send.
  static let qualities = [0.92, 0.8, 0.65, 0.5, 0.35]

  /// The photo as it would be sent now. It is also what a screen shows, so
  /// what the runner sees is what goes.
  @concurrent
  public func finished() async throws -> BlurredPhoto {
    try await tools.privately { try drawn() }
  }

  private func drawn() throws -> BlurredPhoto {
    let blocks = isBlurOn ? marks.blocks : []
    for quality in Self.qualities {
      let jpeg = try JPEGFile.withoutMetadata(
        tools.renderer.jpeg(of: pixels, covering: blocks, quality: quality)
      )
      if jpeg.count <= PhotoLimits.maxBytes {
        return BlurredPhoto(jpeg: jpeg, blur: blur)
      }
    }
    throw PhotoFailure.tooLarge
  }

  private var blur: BlurredPhoto.Blur {
    guard isBlurOn else { return .off }
    return search == .unavailable ? .unchecked : .checked
  }
}
