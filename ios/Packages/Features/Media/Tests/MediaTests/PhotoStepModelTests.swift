import DialedPlatform
import DialedTestSupport
import Foundation
@testable import Media
import Synchronization
import Testing

@MainActor
final class PhotoStepModelTests {
  private let lab = PhotoLab()
  private var used: [BlurredPhoto] = []

  private func make(_ camera: CameraFixture = .photo) -> PhotoStepModel {
    PhotoStepModel(
      tools: lab.tools, camera: FakeCamera(camera), preference: ToldPreference(isOn: false)
    ) { [weak self] in self?.used.append($0) }
  }

  @Test func `the camera's photo is checked, then used`() async throws {
    let step = make()
    #expect(step.hasCamera)
    await step.takePhoto()
    let check = try #require(step.check)
    #expect(!check.isBlurOn, "as the runner left it")
    await check.prepare()
    await step.usePhoto()
    #expect(step.check == nil)
    #expect(used.map(\.blur) == [.off])
  }

  /// A camera that notes what is private while it is open.
  private struct WatchedCamera: Camera {
    let telemetry: MarkedTelemetry
    let seen: @MainActor ([PrivatePath]) -> Void

    var isPresent: Bool {
      true
    }

    func takePhoto() async -> CameraAnswer {
      seen(telemetry.running)
      return .closed
    }
  }

  @Test func `nothing is reported while the camera has a photo`() async {
    var seen: [[PrivatePath]] = []
    let step = PhotoStepModel(
      tools: lab.tools, camera: WatchedCamera(telemetry: lab.telemetry) { seen.append($0) },
      preference: ToldPreference(isOn: false)
    ) { _ in }
    await step.takePhoto()
    #expect(seen == [[.photos]])
    #expect(lab.telemetry.running.isEmpty)
  }

  @Test func `nothing is reported while the library hands a photo over`() async {
    let seen = Mutex<[[PrivatePath]]>([])
    let step = make()
    step.picked { [telemetry = lab.telemetry] in
      seen.withLock { $0.append(telemetry.running) }
      return nil
    }
    await step.check?.prepare()
    #expect(seen.withLock { $0 } == [[.photos]])
    #expect(lab.telemetry.running.isEmpty)
  }

  @Test func `a closed camera changes nothing`() async {
    let step = make(.closed)
    await step.takePhoto()
    #expect(step.check == nil)
    #expect(!step.isCameraOff)
  }

  @Test func `with camera access off it says so`() async {
    let step = make(.denied)
    #expect(step.hasCamera)
    await step.takePhoto()
    #expect(step.isCameraOff)
    #expect(step.check == nil)
  }

  @Test func `a phone with no camera offers the library`() {
    let step = make(.missing)
    #expect(!step.hasCamera)
    step.chooseFromLibrary()
    #expect(step.isPicking)
  }

  @Test func `a photo that is not ready is not used`() async {
    let step = make()
    await step.usePhoto()
    step.picked { nil }
    await step.usePhoto()
    #expect(step.check != nil)
    #expect(used.isEmpty)
  }

  @Test func `a photo whose sheet closed while it was made is dropped`() async throws {
    let step = make()
    step.picked(PhotoLab.card)
    let check = try #require(step.check)
    await check.prepare()
    let (starts, start) = AsyncStream.makeStream(of: Void.self)
    let goOn = DispatchSemaphore(value: 0)
    lab.tell {
      $0.during = {
        start.yield()
        goOn.wait()
      }
    }
    async let using: Void = step.usePhoto()
    for await _ in starts {
      break
    }
    step.check = nil
    goOn.signal()
    await using
    #expect(used.isEmpty)
  }
}
