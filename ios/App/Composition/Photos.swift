import DialedAdapters
import DialedDebugHooks
import DialedDomain
import DialedPlatform
import Foundation
import Gates
import Media

extension CompositionRoot {
  /// The photos of one form, sent with keys of their own.
  func photoQueue(limit: Int, root: RootModel) -> PhotoQueue {
    PhotoQueue(
      limit: limit, uploads: debug.photoUploads(services), newKey: newKey,
      drafts: root.drafts, askGate: { await root.askAgain() }
    )
  }

  func photoStep(use: @escaping @MainActor (BlurredPhoto) -> Void) -> PhotoStepModel {
    PhotoStepModel(
      tools: PhotoTools(
        decoder: ImageIODecoder(), detector: debug.faceDetector() ?? VisionFaceDetector(),
        renderer: BlockRenderer(), telemetry: telemetry
      ),
      camera: camera, preference: SystemBlurPreference(), use: use
    )
  }

  /// A key for one intent of the runner's, sent again with every try.
  func newKey() -> String {
    var generator = SystemRandomNumberGenerator()
    return RunID(at: clock.now(), using: &generator).text
  }
}
