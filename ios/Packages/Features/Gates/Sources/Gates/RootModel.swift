public import DialedDomain
public import DialedPlatform
public import Foundation
public import Observation

/// What the app's root asks of the server.
public protocol GateService: Sendable {
  func accountGate() async throws -> AccountGate
  func needsOnboarding() async throws -> Bool
  func signOut() async throws
}

/// Which screen the whole app shows. The first that applies wins: nobody is
/// signed in, something is unfinished, the app.
@MainActor
@Observable
public final class RootModel {
  public enum Screen: Equatable, Sendable {
    /// Not known yet.
    case starting
    case logIn
    case finishFirst(Unfinished)
    case home
  }

  public private(set) var screen = Screen.starting

  private let sessions: SessionStore
  private let service: any GateService
  private let memory: GateMemory
  private let forget: @Sendable () async -> Void
  /// Numbers the times the gate is asked. An answer counts only if its number
  /// is above `settled`: not when a later one came first, and not when it was
  /// asked about another runner, or before a page of the website opened.
  private var asks = 0
  private var settled = 0
  private var isPageOpen = false

  /// `memory` is the file the last answer is kept in. `forget` removes
  /// everything else the app keeps about a runner.
  public init(
    sessions: SessionStore, service: any GateService, memory: URL,
    forget: @escaping @Sendable () async -> Void
  ) {
    self.sessions = sessions
    self.service = service
    self.memory = GateMemory(file: memory)
    self.forget = forget
  }

  /// Runs for as long as the app does. The gate is asked beside the loop, so
  /// that a change of who is signed in never waits for the server.
  public func run() async {
    await withDiscardingTaskGroup { group in
      if await begin() {
        group.addTask { await self.askGate() }
      }
      for await change in sessions.changes where await changed(to: change) {
        group.addTask { await self.askGate() }
      }
    }
  }

  /// The app came back to the front, or the server refused something for what
  /// is unfinished. Everything is asked again, unless a page of the website is
  /// open: a new screen would close it on the runner.
  public func askAgain() async {
    if isPageOpen {
      return
    }
    switch screen {
    case .starting:
      if await begin() {
        await askGate()
      }
    case .logIn: break
    case .finishFirst, .home: await askGate()
    }
  }

  /// The page where something is finished is open. Nothing changes here until
  /// it closes.
  func pageOpened() {
    isPageOpen = true
    settled = asks
  }

  func pageClosed() async {
    isPageOpen = false
    await askAgain()
  }

  public func signOut() async {
    // It fails only while the phone is locked, when nobody can press it.
    try? await service.signOut()
  }

  /// Shows what is known without the server. Whether there is a runner to ask
  /// the gate about.
  private func begin() async -> Bool {
    let token: SessionToken?
    do {
      token = try await sessions.token()
    } catch {
      // The phone has not been unlocked since it restarted. Nothing is known
      // until then, and sign-in is never shown for it.
      return false
    }
    if token == nil {
      // Also finishes a sign-out the app was closed in the middle of.
      return await changed(to: .signedOut)
    }
    if screen == .starting, let last = memory.read() {
      screen = last
    }
    return true
  }

  /// Whether there is a runner to ask the gate about.
  private func changed(to state: SessionState) async -> Bool {
    settled = asks
    isPageOpen = false
    screen = .starting
    memory.forget()
    await forget()
    if state == .signedIn {
      return true
    }
    screen = .logIn
    return false
  }

  private func askGate() async {
    asks += 1
    let ask = asks
    let answer: Unfinished?
    do {
      answer = try await unfinished()
    } catch {
      await noAnswer(ask)
      return
    }
    guard ask > settled else { return }
    settled = ask
    memory.keep(answer)
    screen = answer.map(Screen.finishFirst) ?? .home
  }

  /// With no answer the runner stays where they are. With nothing shown yet
  /// that is the app, unless what failed is the session itself.
  private func noAnswer(_ ask: Int) async {
    guard await (try? sessions.token()) != nil, ask > settled, screen == .starting else { return }
    screen = .home
  }

  private func unfinished() async throws -> Unfinished? {
    switch try await service.accountGate() {
    case .leaving: .leaving
    case .needsTerms: .terms
    case .needsHandle, .renamed: .username
    case .open: try await service.needsOnboarding() ? .setUp : nil
    }
  }
}
