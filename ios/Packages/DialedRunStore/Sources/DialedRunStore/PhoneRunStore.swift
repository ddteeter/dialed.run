public import DialedDomain
public import DialedPlatform
public import Foundation

/// The runs the phone noticed, and what came of each since. `RunIntake` says
/// which are ready to log.
public actor PhoneRunStore: RunStore, RunOwnership {
  /// What is known of a run beyond what Health said.
  private struct Facts: Codable {
    /// The one the run was sent or found with.
    var metres: Double?
    var serverID: String?
    var kitID: String?
  }

  private let intake: RunIntake
  private let outbox: any Outbox
  private let server: any RunSource
  private let clock: any Clock
  private let file: KeptFile<[UUID: Facts]>
  private let owner: RunOwnerFile
  /// Counts the times the runs were hidden or forgotten, so an answer asked
  /// for before one is never kept or shown after it.
  private var era = 0

  /// `file` is where the facts are kept. `owner` is the one the intake's
  /// store has.
  public init(
    intake: RunIntake, outbox: any Outbox, server: any RunSource, clock: any Clock, file: URL,
    owner: RunOwnerFile
  ) {
    self.intake = intake
    self.outbox = outbox
    self.server = server
    self.clock = clock
    self.file = KeptFile(url: file)
    self.owner = owner
  }

  public func runs() async throws -> [LoggableRun] {
    let waiting = try await intake.ready()
    let facts = try kept()
    return waiting.map { show($0, facts[$0.candidate.id]) }
  }

  public func refresh() async throws {
    let waiting = try await Set(intake.ready().map(\.candidate.id))
    let facts = try kept().filter { waiting.contains($0.key) }
    // What is left is of runs that went after 12 hours.
    try file.write(facts)
    for workout in facts.keys {
      try await catchUp(workout)
    }
  }

  public func open(_ workout: UUID) async throws -> LoggableRun? {
    let asked = era
    try await catchUp(workout)
    let run = try await intake.open(workout)
    try current(asked)
    return try run.map { try show($0, kept()[workout]) }
  }

  public func send(_ workout: UUID, distance: Distance?) async throws -> LoggableRun? {
    let asked = era
    guard let run = try await intake.open(workout) else { throw NotSendable.notWaiting }
    try current(asked)
    if try kept()[workout]?.serverID == nil {
      guard let distance = distance ?? run.candidate.distance else {
        throw NotSendable.noDistance
      }
      let id = try await create(run, distance)
      try current(asked)
      try change(workout) { facts in
        facts.serverID = id.text
        facts.metres = distance.metres
      }
    }
    return try await open(workout)
  }

  public func attached(kit: String, to workout: UUID) async throws {
    try change(workout) { $0.kitID = kit }
    try await intake.attachedKit(to: workout)
  }

  public func savedVerdict(on workout: UUID) async throws {
    try await intake.logged(workout)
    try file.write(kept().filter { $0.key != workout })
  }

  public func signedIn(as runner: String) async throws {
    if try !owner.isOwned(by: runner) {
      try await forgetAll()
    }
    try owner.show(to: runner)
  }

  public func hide() async throws {
    era += 1
    if try !owner.hide() {
      try await forget()
    }
  }

  public func forgetAll() async throws {
    era += 1
    // Hidden first, so that one cut short still shows nobody anything.
    _ = try owner.hide()
    try await forget()
  }

  private func forget() async throws {
    try file.remove()
    try await intake.forgetAll()
    try owner.remove()
  }

  /// A run the server will never take leaves the list. One it takes no more
  /// of today waits for another day.
  private func create(_ run: WaitingRun, _ distance: Distance) async throws -> RunID {
    do {
      return try await outbox.createRun(
        HealthRunPayload(run.candidate, distance: distance), id: run.runID
      )
    } catch RunRefusal.conflict {
      try await savedVerdict(on: run.candidate.id)
      throw RunRefusal.conflict
    } catch let RunRefusal.dailyLimit(count) {
      // The refusal is what the runner has to hear, kept or not.
      try? await intake.pastLimit(run.candidate.id)
      throw RunRefusal.dailyLimit(count)
    }
  }

  /// Takes in what the server says of a run already sent. With no answer, the
  /// run stays as it was last known.
  private func catchUp(_ workout: UUID) async throws {
    guard let id = try kept()[workout]?.serverID.flatMap(RunID.init) else { return }
    let asked = era
    guard let answer = try? await Answer(server.run(id)) else { return }
    try current(asked)
    guard let run = answer.run, !run.hasVerdict else { return try await savedVerdict(on: workout) }
    try change(workout) { facts in
      facts.metres = run.distance.metres
      facts.kitID = run.kitID
    }
    if run.kitID != nil {
      try await intake.attachedKit(to: workout)
    }
  }

  private func show(_ run: WaitingRun, _ facts: Facts?) -> LoggableRun {
    LoggableRun(
      id: run.candidate.id, interval: run.candidate.interval,
      distance: facts?.metres.map(Distance.init) ?? run.candidate.distance,
      serverID: facts?.serverID.flatMap(RunID.init), kitID: facts?.kitID,
      isRecent: run.isRecent(at: clock.now())
    )
  }

  private func kept() throws -> [UUID: Facts] {
    try owner.check()
    return try file.read() ?? [:]
  }

  private func change(_ workout: UUID, _ change: (inout Facts) -> Void) throws {
    var all = try kept()
    change(&all[workout, default: Facts()])
    try file.write(all)
  }

  private func current(_ asked: Int) throws {
    if asked != era {
      throw CancellationError()
    }
  }
}

/// The server's word on a run, also when it is that there is none.
private struct Answer {
  let run: ServerRun?

  init(_ run: ServerRun?) {
    self.run = run
  }
}
