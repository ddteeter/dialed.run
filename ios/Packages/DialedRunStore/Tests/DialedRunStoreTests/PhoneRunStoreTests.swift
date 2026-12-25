import DialedDomain
import DialedPlatform
import DialedRunStore
import Foundation
import Testing

final class PhoneRunStoreTests {
  private let phone = Phone()
  private let server = Server()
  private let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)

  init() async throws {
    try await signIn(folder)
  }

  deinit {
    try? FileManager.default.removeItem(at: folder)
  }

  private func launch(at now: Date = noonish) -> Launch {
    Launch(folder, phone, server, at: now)
  }

  /// A store that has noticed these runs.
  private func store(noticing runs: WorkoutRecord...) async -> PhoneRunStore {
    let app = launch()
    _ = await app.intake.check()
    for run in runs {
      await phone.finish(run)
    }
    _ = await app.intake.check()
    return app.store
  }

  private func serverRun(
    metres: Double = 10000, kitID: String? = nil, hasVerdict: Bool = false
  ) -> ServerRun {
    ServerRun(distance: Distance(metres: metres), kitID: kitID, hasVerdict: hasVerdict)
  }

  @Test func `the list has each run as Health gave it, the latest first`() async throws {
    let late = run()
    let early = run(endedAgo: 7200, metres: nil)
    let store = await store(noticing: early, late)
    let hour = RunDuration(seconds: 3600)
    #expect(try await store.runs() == [
      LoggableRun(
        id: late.id, interval: RunInterval(start: late.start, duration: hour),
        distance: Distance(metres: 10000)
      ),
      LoggableRun(
        id: early.id, interval: RunInterval(start: early.start, duration: hour), distance: nil
      )
    ])
  }

  @Test func `nothing is sent or asked before a run is sent`() async throws {
    let new = run()
    let store = await store(noticing: new)
    try await store.refresh()
    _ = try await store.open(new.id)
    #expect(await server.sent.isEmpty)
    #expect(await server.asked == 0)
  }

  @Test func `opening a run takes what Health has learned since`() async throws {
    let new = run(metres: nil)
    let store = await store(noticing: new)
    await phone.correct(run(id: new.id, metres: 9000))
    #expect(try await store.open(new.id)?.distance == Distance(metres: 9000))
    #expect(try await store.open(UUID()) == nil)
  }

  @Test func `a run is sent once, under the id it was noticed with`() async throws {
    let new = run()
    let store = await store(noticing: new)
    let waiting = try #require(try await launch().intake.ready().first)
    await server.has(serverRun(), as: waiting.runID)
    let sent = try #require(try await store.send(new.id, distance: nil))
    #expect(sent.serverID == waiting.runID)
    #expect(sent.step == .kit)
    #expect(try await launch().store.send(new.id, distance: nil) == sent)
    let calls = await server.sent
    #expect(calls.map(\.id) == [waiting.runID])
    #expect(calls.map(\.run) == [
      HealthRunPayload(waiting.candidate, distance: Distance(metres: 10000))
    ])
  }

  @Test func `a run with no distance is sent with the one typed`() async throws {
    let new = run(metres: nil)
    let store = await store(noticing: new)
    await #expect(throws: NotSendable.noDistance) { try await store.send(new.id, distance: nil) }
    await server.goDown()
    let typed = Distance(metres: 7000)
    #expect(try await store.send(new.id, distance: typed)?.distance == typed)
    let waiting = try #require(try await launch().intake.ready().first)
    #expect(await server.sent.map(\.run) == [HealthRunPayload(waiting.candidate, distance: typed)])
    // Once sent, the distance is the server's.
    #expect(try await store.send(new.id, distance: Distance(metres: 1))?.distance == typed)
    #expect(try await launch().store.runs().map(\.distance) == [typed])
    #expect(await server.sent.count == 1)
  }

  @Test func `a distance that was not sent is forgotten`() async throws {
    let new = run(metres: nil)
    let store = await store(noticing: new)
    await server.refuse(with: Failed())
    await #expect(throws: Failed.self) {
      try await store.send(new.id, distance: Distance(metres: 62000))
    }
    #expect(try await store.runs().map(\.distance) == [nil])
    #expect(try await store.open(new.id)?.distance == nil)
    await server.refuse(with: nil)
    await #expect(throws: NotSendable.noDistance) { try await store.send(new.id, distance: nil) }
    #expect(await server.sent.isEmpty)
  }

  @Test func `a run that is not in the list is not sent`() async {
    let store = await store()
    await #expect(throws: NotSendable.notWaiting) { try await store.send(UUID(), distance: nil) }
  }

  @Test func `a run that could not be sent can be sent again`() async throws {
    let new = run()
    let store = await store(noticing: new)
    await server.refuse(with: Failed())
    await #expect(throws: Failed.self) { try await store.send(new.id, distance: nil) }
    #expect(try await store.runs().map(\.serverID) == [nil])
  }

  @Test func `a run the server will never take leaves the list`() async throws {
    let new = run()
    let store = await store(noticing: new)
    await server.refuse(with: RunRefusal.conflict)
    await #expect(throws: RunRefusal.conflict) { try await store.send(new.id, distance: nil) }
    #expect(try await store.runs().isEmpty)
  }

  @Test func `a run past the day's limit stays, to be sent another day`() async throws {
    let new = run()
    let store = await store(noticing: new)
    await server.refuse(with: RunRefusal.dailyLimit(30))
    await #expect(throws: RunRefusal.dailyLimit(30)) { try await store.send(new.id, distance: nil) }
    let tomorrow = launch(at: noonish + 24 * 3600)
    _ = await tomorrow.intake.check()
    #expect(try await tomorrow.store.runs().map(\.id) == [new.id])
    await server.refuse(with: nil)
    await server.goDown()
    #expect(try await tomorrow.store.send(new.id, distance: nil)?.step == .kit)
    #expect(try await tomorrow.store.runs().map(\.id) == [new.id])
    #expect(await server.sent.count == 1)
  }

  @Test func `a run already there is shown as the server has it`() async throws {
    let new = run()
    let store = await store(noticing: new)
    let theirs = try #require(RunID("01KD0000000000000000000000"))
    await server.alreadyHas(serverRun(metres: 9876, kitID: "kit"), as: theirs)
    let sent = try #require(try await store.send(new.id, distance: nil))
    #expect(sent.serverID == theirs)
    #expect(sent.distance == Distance(metres: 9876))
    #expect(sent.kitID == "kit")
    #expect(sent.step == .verdict)
  }

  @Test func `a run already there with a verdict has nothing left to log`() async throws {
    let new = run()
    let store = await store(noticing: new)
    let theirs = try #require(RunID("01KD0000000000000000000000"))
    await server.alreadyHas(serverRun(kitID: "kit", hasVerdict: true), as: theirs)
    #expect(try await store.send(new.id, distance: nil) == nil)
    #expect(try await store.runs().isEmpty)
  }

  @Test func `a run with a kit waits for its verdict past the 12 hours`() async throws {
    let new = run()
    let bare = run(endedAgo: 7200)
    let store = await store(noticing: new, bare)
    await server.goDown()
    _ = try await store.send(new.id, distance: nil)
    _ = try await store.send(bare.id, distance: nil)
    try await store.attached(kit: "kit", to: new.id)
    #expect(await phone.shown == [.finishedRun(bare.id)])

    let nextDay = launch(at: noonish + 24 * 3600).store
    let left = try await nextDay.runs()
    #expect(left.map(\.id) == [new.id])
    #expect(left.map(\.step) == [.verdict])
    #expect(left.map(\.isRecent) == [false])

    try await nextDay.savedVerdict(on: new.id)
    #expect(try await nextDay.runs().isEmpty)
  }

  @Test func `what happened on the web is taken in, and only asked of runs that wait`() async throws {
    let kitted = run()
    let judged = run(endedAgo: 7200)
    let deleted = run(endedAgo: 14400)
    let old = run(endedAgo: 11 * 3600)
    let store = await store(noticing: kitted, judged, deleted, old)
    for workout in [kitted, judged, deleted, old] {
      let id = try #require(try await launch().intake.open(workout.id)).runID
      await server.has(serverRun(), as: id)
      _ = try await store.send(workout.id, distance: nil)
      if workout.id == kitted.id {
        await server.has(serverRun(kitID: "web"), as: id)
      } else if workout.id == judged.id {
        await server.has(serverRun(kitID: "web", hasVerdict: true), as: id)
      } else {
        await server.has(nil, as: id)
      }
    }
    let asked = await server.asked
    let later = launch(at: noonish + 2 * 3600).store
    try await later.refresh()
    #expect(try await later.runs().map(\.id) == [kitted.id])
    #expect(try await later.runs().map(\.step) == [.verdict])
    #expect(await server.asked == asked + 3)
    // The run that went after 12 hours left nothing behind.
    let file = try String(contentsOf: folder.appending(path: "runs"), encoding: .utf8)
    #expect(!file.contains(old.id.uuidString))
    #expect(file.contains(kitted.id.uuidString))
    #expect(!file.contains(judged.id.uuidString))
    // A kit from the web keeps its run past the 12 hours too.
    #expect(try await launch(at: noonish + 24 * 3600).store.runs().map(\.id) == [kitted.id])
  }

  @Test func `a kit taken off on the web is asked for again`() async throws {
    let new = run()
    let store = await store(noticing: new)
    let id = try #require(try await launch().intake.ready().first).runID
    await server.has(serverRun(), as: id)
    _ = try await store.send(new.id, distance: nil)
    try await store.attached(kit: "kit", to: new.id)
    #expect(try await store.open(new.id)?.step == .kit)
  }

  @Test func `with no signal a sent run is shown as last known`() async throws {
    let new = run()
    let store = await store(noticing: new)
    await server.goDown()
    let sent = try await store.send(new.id, distance: nil)
    try await store.refresh()
    #expect(try await store.open(new.id) == sent)
    #expect(try await store.runs() == [sent])
  }
}
