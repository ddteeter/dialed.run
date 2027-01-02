import DialedDomain
import DialedPlatform
import Foundation
import Testing

/// Apple's observer: one started before the question hears nothing, ever.
private actor FakeAlerts: WorkoutAlerts {
  private let phone: FakePhone
  private let refusesDelivery: Bool
  private var changed: (@Sendable () async -> Void)?
  private(set) var starts = 0

  init(_ phone: FakePhone, refusesDelivery: Bool = false) {
    self.phone = phone
    self.refusesDelivery = refusesDelivery
  }

  func start(_ changed: @escaping @Sendable () async -> Void) async throws {
    starts += 1
    guard await phone.permission == .asked else { throw Failed() }
    self.changed = changed
    if refusesDelivery {
      throw Failed()
    }
  }

  func workoutSaved() async {
    await changed?()
  }
}

struct RunWatchTests {
  private let phone = FakePhone()
  private let intake: RunIntake

  init() {
    intake = RunIntake(
      source: phone, access: phone, store: phone,
      prompts: phone, known: phone, clock: StoppedClock(instant: noonish),
      telemetry: NoTelemetry()
    ) {}
  }

  @Test func `the first run after Health is allowed is asked about, in the same launch`() async throws {
    let alerts = FakeAlerts(phone)
    let watch = RunWatch(access: phone, alerts: alerts, intake: intake)
    await phone.set { $0.permission = .notAsked }
    #expect(await watch.look() == .notSetUp)
    #expect(await alerts.starts == 0)

    try await phone.ask()
    let first = run()
    await phone.set {
      $0.batches = [WorkoutBatch(records: [], next: place(1)), WorkoutBatch(records: [first], next: place(2))]
    }
    #expect(await watch.look() == .done)
    #expect(await phone.events == [.read(.startingNow), .saved])

    await alerts.workoutSaved()
    #expect(await phone.events.suffix(3) == [
      .read(place(1)), .saved, .posted(.finishedRun(first.id))
    ])
  }

  @Test(arguments: [true, false])
  func `every look reads, and only the first starts the alerts`(refusesDelivery: Bool) async {
    let alerts = FakeAlerts(phone, refusesDelivery: refusesDelivery)
    let watch = RunWatch(access: phone, alerts: alerts, intake: intake)
    async let first = watch.look()
    async let second = watch.look()
    #expect(await [first, second] == [.done, .done])
    #expect(await alerts.starts == 1)
    #expect(await phone.events.count { $0 != .saved } == 2)
  }

  @Test func `a locked phone still starts the alerts`() async {
    let alerts = FakeAlerts(phone)
    let watch = RunWatch(access: phone, alerts: alerts, intake: intake)
    await phone.set { $0.isLocked = true }
    #expect(await watch.look() == .tryAgain)
    #expect(await alerts.starts == 1)
  }
}
