import CoreGraphics
import DialedDomain
@testable import DialedPlatform
import Foundation
import Synchronization
import Testing

/// Nothing is reported while a runner's Health data or photo is in hand, so
/// each step that touches one runs inside its mark (D-256).
struct PrivateWorkTests {
  /// What was marked at each call.
  private final class Watched: Sendable {
    let telemetry = MarkedTelemetry()
    private let marks = Mutex<[[PrivatePath]]>([])

    var seen: [[PrivatePath]] {
      marks.withLock { $0 }
    }

    func note() {
      let running = telemetry.running
      marks.withLock { $0.append(running) }
    }
  }

  /// Apple Health and the store, which hold one run.
  private struct Health: WorkoutSource, RunIntakeStore {
    let watched: Watched
    let phone: FakePhone

    func workouts(after anchor: WorkoutAnchor) async throws -> WorkoutBatch {
      watched.note()
      return try await phone.workouts(after: anchor)
    }

    func workout(_ id: UUID) async throws -> WorkoutRecord? {
      watched.note()
      return try await phone.workout(id)
    }

    func load() async throws -> HealthIntake {
      watched.note()
      return try await phone.load()
    }

    func save(_ intake: HealthIntake) async throws {
      watched.note()
      try await phone.save(intake)
    }

    func forget() async throws {
      watched.note()
      try await phone.forget()
    }
  }

  private struct Photo: PhotoDecoder, FaceDetector, BlurRenderer {
    let watched: Watched

    var tools: PhotoTools {
      PhotoTools(decoder: self, detector: self, renderer: self, telemetry: watched.telemetry)
    }

    func pixels(of _: Data, longEdge _: Int) throws -> CGImage {
      watched.note()
      return try blank(400, 300)
    }

    func faces(in _: CGImage, on _: PhotoRegion) async throws -> [PhotoRegion] {
      watched.note()
      return []
    }

    func jpeg(of _: CGImage, covering _: [BlurBlocks], quality _: Double) throws -> Data {
      watched.note()
      return Data([0xFF, 0xD8, 0xFF, 0xDA, 0, 2])
    }
  }

  private let watched = Watched()

  @Test func `every step with a run from Health is private`() async throws {
    let phone = FakePhone()
    let health = Health(watched: watched, phone: phone)
    let new = run()
    await phone.set {
      $0.batches = [WorkoutBatch(records: [new], next: place(1))]
      $0.records = [new]
    }
    let intake = RunIntake(
      source: health, access: phone, store: health, prompts: phone, known: phone,
      clock: StoppedClock(instant: noonish), telemetry: watched.telemetry
    ) {}
    #expect(await intake.check() == .done)
    // The list, the look and the change after it.
    #expect(watched.seen == Array(repeating: [.health], count: 3))
    #expect(try await intake.ready().count == 1)
    #expect(try await intake.open(new.id) != nil)
    try await intake.forgetAll()
    #expect(watched.seen == Array(repeating: [.health], count: 8))
    #expect(watched.telemetry.running.isEmpty)
  }

  @Test func `a photo is private while it is read, looked at and drawn`() async throws {
    let photo = Photo(watched: watched)
    let draft = try await PhotoDraft.open(
      OriginalPhoto(file: Data("file".utf8)), isBlurOn: true, with: photo.tools
    )
    let whileOpening = watched.seen
    #expect(whileOpening.count > 1)
    #expect(whileOpening.allSatisfy { $0 == [.photos] })
    #expect(watched.telemetry.running.isEmpty)
    _ = try await draft.finished()
    #expect(watched.seen == whileOpening + [[.photos]])
    #expect(watched.telemetry.running.isEmpty)
  }
}
