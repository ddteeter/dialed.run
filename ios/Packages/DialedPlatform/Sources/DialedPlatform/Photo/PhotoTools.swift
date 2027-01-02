public import CoreGraphics
public import DialedDomain
public import Foundation

/// Reads a picture file.
public protocol PhotoDecoder: Sendable {
  /// The picture the right way up, its longest edge no more than `longEdge`.
  /// Throws when the file is not a picture.
  func pixels(of file: Data, longEdge: Int) throws -> CGImage
}

/// Finds the faces in a photo, on the phone.
public protocol FaceDetector: Sendable {
  /// Where each face on `part` of the photo is, from the part's own top left.
  /// None is an answer; throws when it could not look.
  func faces(in photo: CGImage, on part: PhotoRegion) async throws -> [PhotoRegion]
}

/// Draws a photo with parts of it reduced to blocks.
public protocol BlurRenderer: Sendable {
  /// The photo as a JPEG in sRGB, with `blocks` drawn over it in order.
  func jpeg(of photo: CGImage, covering blocks: [BlurBlocks], quality: Double) throws -> Data
}

/// What turns an original into something that may be sent.
public struct PhotoTools: Sendable {
  let decoder: any PhotoDecoder
  let detector: any FaceDetector
  let renderer: any BlurRenderer
  private let telemetry: any Telemetry

  public init(
    decoder: any PhotoDecoder, detector: any FaceDetector, renderer: any BlurRenderer,
    telemetry: any Telemetry
  ) {
    self.decoder = decoder
    self.detector = detector
    self.renderer = renderer
    self.telemetry = telemetry
  }

  /// Runs work that has a runner's photo in hand. Nothing that goes wrong
  /// while it runs is reported.
  public func privately<Success>(_ work: () async throws -> Success) async rethrows -> Success {
    try await telemetry.privately(.photos, work)
  }
}

public enum PhotoFailure: Error, Equatable {
  /// It is not a picture this phone can read.
  case unreadable
  /// It cannot be made small enough to send.
  case tooLarge
}
