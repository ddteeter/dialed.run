import DialedDomain
import DialedPlatform
import DialedRunStore
import Foundation
import Testing

/// What becomes of a runner's waiting runs when the session changes.
final class RunOwnerTests {
  private let phone = Phone()
  private let server = Server()
  private let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
  private let dana = run(metres: nil)

  /// Dana is signed in, with a run waiting that was sent with the distance
  /// they typed. The server answers nothing more about it.
  init() async throws {
    try await signIn(folder)
    let app = launch()
    _ = await app.intake.check()
    await phone.finish(dana)
    _ = await app.intake.check()
    await server.goDown()
    _ = try await app.store.send(dana.id, distance: Distance(metres: 7000))
  }

  deinit {
    try? FileManager.default.removeItem(at: folder)
  }

  private func launch(_ server: Server? = nil) -> Launch {
    Launch(folder, phone, server ?? self.server)
  }

  private func expectDanas(_ store: PhoneRunStore) async throws {
    let runs = try await store.runs()
    #expect(runs.map(\.id) == [dana.id])
    #expect(runs.map(\.distance) == [Distance(metres: 7000)])
  }

  private func expectNothingKept() {
    for name in ["runs", "owner", "intake"] {
      #expect(!FileManager.default.fileExists(atPath: folder.appending(path: name).path))
    }
  }

  @Test func `a start with the same runner signed in shows their runs, before the server answers`() async throws {
    try await expectDanas(launch().store)
    let app = launch()
    try await app.store.signedIn(as: "dana")
    try await expectDanas(app.store)
  }

  @Test func `a sign-out leaves nothing`() async throws {
    let store = launch().store
    #expect(await phone.shown == [.finishedRun(dana.id)])
    try await store.forgetAll()
    #expect(await phone.shown.isEmpty)
    expectNothingKept()
    await #expect(throws: RunsHidden.self) { try await store.runs() }
    try await store.signedIn(as: "dana")
    #expect(try await store.runs().isEmpty)
    // Signing out twice, as when the first was cut short, is not an error.
    try await store.forgetAll()
    try await store.forgetAll()
  }

  @Test func `a sign-out that could not finish shows nothing, and can be done again`() async throws {
    let intake = folder.appending(path: "intake").path
    try FileManager.default.setAttributes([.immutable: true], ofItemAtPath: intake)
    await #expect(throws: CocoaError.self) { try await launch().store.forgetAll() }
    try FileManager.default.setAttributes([.immutable: false], ofItemAtPath: intake)
    await #expect(throws: RunsHidden.self) { try await launch().store.runs() }
    try await launch().store.forgetAll()
    try await launch().store.signedIn(as: "dana")
    #expect(try await launch().store.runs().isEmpty)
  }

  @Test func `another runner never sees them`() async throws {
    let app = launch()
    try await app.store.signedIn(as: "sam")
    #expect(try await app.store.runs().isEmpty)
    #expect(await phone.shown.isEmpty)
    #expect(await app.intake.check() == .done)
    #expect(try await app.store.runs().isEmpty)
    try await app.store.signedIn(as: "dana")
    #expect(try await app.store.runs().isEmpty)
  }

  @Test func `a session that ended hides them, and the same runner has them back`() async throws {
    try await launch().store.hide()
    // The app was closed before anyone signed in, and found no session.
    let app = launch()
    try await app.store.hide()
    await #expect(throws: RunsHidden.self) { try await app.store.runs() }
    await #expect(throws: RunsHidden.self) { try await app.store.refresh() }
    await #expect(throws: RunsHidden.self) { try await app.store.open(dana.id) }
    await #expect(throws: RunsHidden.self) { try await app.store.send(dana.id, distance: nil) }
    await #expect(throws: RunsHidden.self) { try await app.store.attached(kit: "kit", to: dana.id) }
    await #expect(throws: RunsHidden.self) { try await app.store.savedVerdict(on: dana.id) }
    try await app.store.signedIn(as: "dana")
    try await expectDanas(app.store)
  }

  @Test func `a phone with no space left hides them, and has them back`() async throws {
    try fillThePhone()
    let app = launch()
    try await app.store.hide()
    await #expect(throws: RunsHidden.self) { try await app.store.runs() }
    #expect(await app.intake.check() == .tryAgain)
    try await app.store.signedIn(as: "dana")
    try await expectDanas(app.store)
  }

  @Test func `a phone with no space left can sign out`() async throws {
    try fillThePhone()
    let store = launch().store
    try await store.forgetAll()
    expectNothingKept()
    await #expect(throws: RunsHidden.self) { try await store.runs() }
  }

  /// Files can be read and deleted, and none can be written.
  private func fillThePhone() throws {
    let chmod = Process()
    chmod.executableURL = URL(filePath: "/bin/chmod")
    chmod.arguments = ["+a", "everyone deny add_file,add_subdirectory", folder.path]
    try chmod.run()
    chmod.waitUntilExit()
    #expect(throws: CocoaError.self) {
      try Data().write(to: folder.appending(path: "more"), options: .atomic)
    }
  }

  @Test func `another runner does not have them back`() async throws {
    try await launch().store.hide()
    let store = launch().store
    try await store.signedIn(as: "sam")
    #expect(try await store.runs().isEmpty)
  }

  @Test func `a run finished while nobody is signed in is noticed when they are back`() async throws {
    let app = launch()
    try await app.store.hide()
    let new = run(endedAgo: 7200)
    await phone.finish(new)
    #expect(await app.intake.check() == .tryAgain)
    #expect(await phone.shown == [.finishedRun(dana.id)])
    try await app.store.signedIn(as: "dana")
    #expect(await app.intake.check() == .done)
    #expect(try await app.store.runs().map(\.id) == [dana.id, new.id])
  }

  @Test(arguments: [nil, "{}"])
  func `runs with no word of whose they are are forgotten`(owner: String?) async throws {
    let file = folder.appending(path: "owner")
    try FileManager.default.removeItem(at: file)
    try owner.map { try Data($0.utf8).write(to: file) }
    try await launch().store.hide()
    expectNothingKept()
    #expect(await phone.shown.isEmpty)
  }

  @Test func `at a sign-in too, runs that are nobody's are not theirs`() async throws {
    try FileManager.default.removeItem(at: folder.appending(path: "owner"))
    let store = launch().store
    try await store.signedIn(as: "dana")
    #expect(try await store.runs().isEmpty)
  }

  @Test func `an owner that may not be read now is not taken for none`() async throws {
    let path = folder.appending(path: "owner").path
    try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: path)
    let store = launch().store
    await #expect(throws: CocoaError.self) { try await store.hide() }
    await #expect(throws: CocoaError.self) { try await store.signedIn(as: "sam") }
    await #expect(throws: CocoaError.self) { try await store.runs() }
    try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: path)
    try await expectDanas(store)
  }

  @Test func `a phone nobody has signed in on has nothing to hide`() async throws {
    try await launch().store.forgetAll()
    try await launch().store.hide()
    expectNothingKept()
  }

  @Test func `a run being sent at a sign-out is not kept`() async throws {
    let new = run(endedAgo: 7200)
    await phone.finish(new)
    let app = launch()
    _ = await app.intake.check()
    await server.during { try? await app.store.forgetAll() }
    await #expect(throws: CancellationError.self) {
      try await app.store.send(new.id, distance: nil)
    }
    expectNothingKept()
  }

  @Test func `an answer on its way at a sign-out is not kept`() async throws {
    await server.goDown()
    let sent = try #require(try await launch().store.send(dana.id, distance: nil)?.serverID)
    let back = Server()
    await back.has(
      ServerRun(distance: Distance(metres: 7000), kitID: nil, hasVerdict: false), as: sent
    )
    let store = launch(back).store
    await back.during { try? await store.forgetAll() }
    await #expect(throws: CancellationError.self) { try await store.open(dana.id) }
    expectNothingKept()
  }
}
