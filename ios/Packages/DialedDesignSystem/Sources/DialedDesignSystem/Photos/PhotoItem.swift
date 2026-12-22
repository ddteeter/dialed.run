public import Foundation
import DialedDesignCore
import DialedDomain
import SwiftUI
import UIKit

/// A photo to show, and how to get it. The views never know where it comes
/// from: a screen passes its loader in.
public struct PhotoItem: Identifiable, Sendable {
  public let id: String
  private let load: @Sendable () async throws -> Data

  public init(id: String, load: @escaping @Sendable () async throws -> Data) {
    self.id = id
    self.load = load
  }
}

/// How far a photo has got.
enum PhotoPhase {
  case loading
  case shown(UIImage)
  /// It could not be fetched, or was not a picture. Which one is not said.
  case failed

  var isFailed: Bool {
    if case .failed = self {
      true
    } else {
      false
    }
  }
}

extension PhotoItem {
  /// Fetches the photo and decodes it off the main thread.
  func fetched() async -> PhotoPhase {
    do {
      let bytes = try await load()
      guard let image = await UIImage(data: bytes)?.byPreparingForDisplay() else {
        return .failed
      }
      return .shown(image)
    } catch is CancellationError {
      return .loading
    } catch {
      return .failed
    }
  }
}

extension View {
  /// Loads the photo while the view is on screen.
  func loading(_ photo: PhotoItem, into phase: Binding<PhotoPhase>) -> some View {
    task(id: photo.id) {
      phase.wrappedValue = .loading
      phase.wrappedValue = await photo.fetched()
    }
  }
}

/// The hatch that means there is no photo to see.
struct Hatched: View {
  var body: some View {
    Rectangle()
      .fill(.role(.photo))
      .overlay { Hatch().stroke(.role(.hairline), lineWidth: Stripes.width) }
  }
}

/// What stands where a photo did not load: the hatch, and the words at the
/// bottom left. It is drawn only; the photo's own label says it.
struct FailedPhoto: View {
  var body: some View {
    Hatched()
      .overlay(alignment: .bottomLeading) {
        MonoText(Forms(CopyKey.photo(.failed).text), .extraSmall, in: .muted)
          .padding(Space.step3)
      }
      .clipped()
      .accessibilityHidden(true)
  }
}
