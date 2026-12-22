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
  /// Counts the changes of who is signed in, so that an answer about one
  /// runner never shows a screen to the next.
  private var era = 0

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

  /// Runs for as long as the app does.
  public func run() async {
    await start()
    for await change in sessions.changes {
      await changed(to: change)
    }
  }

  /// The app came back to the front, a page of the website closed, or the
  /// server refused something for what is unfinished. Everything is asked
  /// again.
  public func askAgain() async {
    switch screen {
    case .starting: await start()
    case .logIn: break
    case .finishFirst, .home: await askGate()
    }
  }

  public func signOut() async {
    // It fails only while the phone is locked, when nobody can press it.
    try? await service.signOut()
  }

  private func start() async {
    let token: SessionToken?
    do {
      token = try await sessions.token()
    } catch {
      // The phone has not been unlocked since it restarted. Nothing is known
      // until then, and sign-in is never shown for it.
      return
    }
    if token == nil {
      // Also finishes a sign-out the app was closed in the middle of.
      await changed(to: .signedOut)
    } else {
      await askGate()
    }
  }

  private func changed(to state: SessionState) async {
    era += 1
    screen = .starting
    memory.keep(nil)
    await forget()
    if state == .signedIn {
      await askGate()
    } else {
      screen = .logIn
    }
  }

  private func askGate() async {
    let asked = era
    let answer: Unfinished?
    do {
      answer = try await unfinished()
    } catch {
      await noAnswer(asked)
      return
    }
    guard asked == era else { return }
    memory.keep(answer)
    show(answer)
  }

  /// With no answer the runner stays where they are. At a start that is the
  /// last thing the server said, unless what failed is the session itself.
  private func noAnswer(_ asked: Int) async {
    guard await (try? sessions.token()) != nil, asked == era, screen == .starting else { return }
    show(memory.read())
  }

  private func show(_ unfinished: Unfinished?) {
    screen = unfinished.map(Screen.finishFirst) ?? .home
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
