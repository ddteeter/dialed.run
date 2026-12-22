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

  /// Dana is signed in, with a run waiting and its distance typed.
  init() async throws {
    try await signIn(folder)
    let app = launch()
    _ = await app.intake.check()
    await phone.finish(dana)
    _ = await app.intake.check()
    try await app.store.type(Distance(metres: 7000), for: dana.id)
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
    for name in ["runs", "owner"] {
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
    let file = folder.appending(path: "intake")
    let aside = folder.appending(path: "aside")
    try FileManager.default.moveItem(at: file, to: aside)
    // A folder in its place, which no file can be written over.
    try FileManager.default.createDirectory(
      at: file.appending(path: "full"), withIntermediateDirectories: true
    )
    await #expect(throws: CocoaError.self) { try await launch().store.forgetAll() }
    try FileManager.default.removeItem(at: file)
    try FileManager.default.moveItem(at: aside, to: file)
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
    await #expect(throws: RunsHidden.self) { try await app.store.send(dana.id) }
    await #expect(throws: RunsHidden.self) {
      try await app.store.type(Distance(metres: 1), for: dana.id)
    }
    await #expect(throws: RunsHidden.self) { try await app.store.attached(kit: "kit", to: dana.id) }
    await #expect(throws: RunsHidden.self) { try await app.store.savedVerdict(on: dana.id) }
    try await app.store.signedIn(as: "dana")
    try await expectDanas(app.store)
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
    let store = launch().store
    await server.during { try? await store.forgetAll() }
    await #expect(throws: CancellationError.self) { try await store.send(dana.id) }
    expectNothingKept()
  }

  @Test func `an answer on its way at a sign-out is not kept`() async throws {
    await server.goDown()
    let sent = try #require(try await launch().store.send(dana.id)?.serverID)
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
