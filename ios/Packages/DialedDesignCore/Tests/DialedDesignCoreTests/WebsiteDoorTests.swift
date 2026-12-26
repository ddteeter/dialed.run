import DialedDesignCore
import Foundation
import Testing

/// The website's pages stay shut until the last runner's data is gone.
@MainActor
final class WebsiteDoorTests {
  private let note = FileManager.default.temporaryDirectory
    .appending(path: UUID().uuidString).appending(path: "website")
  private let clearings = Held()
  private let sleeps = Held()
  private var slept: [Duration] = []

  deinit {
    try? FileManager.default.removeItem(at: note.deletingLastPathComponent())
  }

  private var isNoted: Bool {
    FileManager.default.fileExists(atPath: note.path)
  }

  private func door() -> WebsiteDoor {
    WebsiteDoor(note: note) { [self] in
      slept.append($0)
      await sleeps.wait()
    } clear: { [clearings] in
      await clearings.wait()
    }
  }

  @Test func `pages open on a phone nobody has signed out of`() async {
    let door = door()
    await settle()
    #expect(door.state == .open)
    #expect(clearings.count == 0)
  }

  @Test func `a sign-out shuts the pages until the data is gone`() async throws {
    let door = door()
    door.forget()
    #expect(door.state == .waiting)
    #expect(isNoted)
    try await clearings.arrives(1)
    clearings.finish(0)
    await settle()
    #expect(door.state == .open)
    #expect(!isNoted)
  }

  @Test func `a start after one that was cut short clears again`() async throws {
    door().forget()
    try await clearings.arrives(1)
    let next = door()
    #expect(next.state == .waiting)
    try await clearings.arrives(2)
    clearings.finish(1)
    await settle()
    #expect(next.state == .open)
    #expect(!isNoted)
  }

  @Test func `a clearing from before the last sign-out opens nothing`() async throws {
    let door = door()
    door.forget()
    try await clearings.arrives(1)
    door.forget()
    try await clearings.arrives(2)
    clearings.finish(0)
    await settle()
    #expect(door.state == .waiting)
    #expect(isNoted)
    clearings.finish(1)
    await settle()
    #expect(door.state == .open)
  }

  @Test func `ten seconds with no answer is said, and the answer still opens the pages`() async throws {
    let door = door()
    door.forget()
    try await sleeps.arrives(1)
    #expect(slept == [.seconds(10)])
    sleeps.finish(0)
    await settle()
    #expect(door.state == .late)
    #expect(door.lateWaits == 1)
    clearings.finish(0)
    await settle()
    #expect(door.state == .open)
  }

  @Test func `trying again clears again, and waits as long again`() async throws {
    let door = door()
    door.forget()
    try await sleeps.arrives(1)
    sleeps.finish(0)
    await settle()
    door.tryAgain()
    #expect(door.state == .waiting)
    try await clearings.arrives(2)
    try await sleeps.arrives(2)
    sleeps.finish(1)
    await settle()
    #expect(door.state == .late)
    #expect(door.lateWaits == 2)
    clearings.finish(1)
    await settle()
    #expect(door.state == .open)
  }

  @Test func `an earlier wait does not end a later one`() async throws {
    let door = door()
    door.forget()
    try await sleeps.arrives(1)
    door.tryAgain()
    try await sleeps.arrives(2)
    sleeps.finish(0)
    await settle()
    #expect(door.state == .waiting)
  }

  @Test func `a wait that ends after the pages opened says nothing`() async throws {
    let door = door()
    door.forget()
    try await clearings.arrives(1)
    clearings.finish(0)
    await settle()
    sleeps.finish(0)
    await settle()
    #expect(door.state == .open)
    #expect(door.lateWaits == 0)
  }

  @Test func `a page that was open is cleared after it closes`() async throws {
    let door = door()
    door.pageOpened()
    door.forget()
    await settle()
    #expect(clearings.count == 0)
    #expect(door.state == .waiting)
    door.pageClosed()
    try await clearings.arrives(1)
    clearings.finish(0)
    await settle()
    #expect(door.state == .open)
  }

  @Test func `a clearing from before a page closed opens nothing`() async throws {
    let door = door()
    door.forget()
    try await clearings.arrives(1)
    door.pageOpened()
    door.pageClosed()
    try await clearings.arrives(2)
    clearings.finish(0)
    await settle()
    #expect(door.state == .waiting)
    clearings.finish(1)
    await settle()
    #expect(door.state == .open)
  }

  @Test func `closing a page while signed in clears nothing`() async {
    let door = door()
    door.pageOpened()
    door.pageClosed()
    await settle()
    #expect(door.state == .open)
    #expect(clearings.count == 0)
  }

  @Test func `the wait is a real one`() async {
    let door = WebsiteDoor(note: note) {}
    door.forget()
    await settle()
    #expect(door.state == .open)
    #expect(!isNoted)
  }

  /// Lets what is ready to run do so.
  private func settle() async {
    for _ in 0 ..< 50 {
      await Task.yield()
    }
  }
}

/// Calls that wait until a test ends them, in the order they came.
@MainActor
private final class Held {
  private var calls: [CheckedContinuation<Void, Never>?] = []

  var count: Int {
    calls.count
  }

  func wait() async {
    await withCheckedContinuation { calls.append($0) }
  }

  /// Fails, and does not hang, where the call never comes.
  func arrives(_ count: Int) async throws {
    for _ in 0 ..< 1000 where calls.count < count {
      await Task.yield()
    }
    try #require(calls.count >= count)
  }

  func finish(_ index: Int) {
    calls[index]?.resume()
    calls[index] = nil
  }

  isolated deinit {
    for call in calls {
      call?.resume()
    }
  }
}
