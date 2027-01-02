public import DialedDesignCore
public import DialedDomain
public import DialedPlatform
public import DialedRunStore
public import Foundation
public import Observation

/// What the app's root asks of the server.
public protocol GateService: Sendable {
  func accountGate() async throws -> AccountGate
  func needsOnboarding() async throws -> Bool
  func signOut() async throws
  /// The oldest version the server still answers, where it names one. It is
  /// asked with nobody signed in too.
  func oldestVersion() async throws -> String?
  /// The id of the runner whose session this is.
  func runner() async throws -> String
}

/// Which screen the whole app shows. The first that applies wins: this
/// version is too old, nobody is signed in, something is unfinished, the app.
@MainActor
@Observable
public final class RootModel {
  public enum Screen: Equatable, Sendable {
    /// Not known yet.
    case starting
    /// The server no longer answers this version.
    case update
    case logIn
    /// The session ended over something typed, which only the same runner can
    /// carry on with (S-12).
    case logInAgain(Account)
    case finishFirst(Unfinished)
    case home
  }

  /// What to ask the server next. An answer takes as long as the signal does,
  /// so nothing that must happen now waits for one.
  private enum Question {
    case gate, version
  }

  public private(set) var screen = Screen.starting {
    didSet {
      let cover = screen.cover(isHeld: keepsForm)
      drafts.show(cover)
      if cover != nil {
        over = screen
      }
    }
  }

  /// What is laid over a form. It stays as it was while it goes away.
  public private(set) var over = Screen.starting

  /// What the forms on screen hold. While it is something, `screen` is laid
  /// over them.
  public let drafts: Drafts

  private let sessions: SessionStore
  private let service: any GateService
  /// What the gate last said. It is one runner's.
  private let memory: GateMemory
  private var oldest: OldestVersion
  /// The account whose copies the phone keeps, for a start after the app was
  /// closed between a new runner's sign-in and the removal of those copies.
  private let owner: KeptWord
  private let runs: any RunOwnership
  private let forget: @Sendable () async -> Bool
  /// Numbers the times the gate is asked. An answer counts only if its number
  /// is above `settled`: not when a later one came first, and not when it was
  /// asked about another runner, or before a page of the website opened.
  private var asks = 0
  private var settled = 0
  private var isPageOpen = false
  /// Counts the changes of who is signed in, so that the runs are never told
  /// about the runner before.
  private var era = 0
  private var loop: Task<Void, Never>?
  /// Whom the runs were last told they belong to. Nobody, since that changed
  /// or a telling failed.
  private var toldRunner: String?

  /// `memory` is the file the last answer is kept in. `forget` removes
  /// what the app can load again, and says whether all of it went. `runs` is
  /// told what happened and decides for itself, because a run waiting to be
  /// logged is nowhere else (#1970).
  public init(
    sessions: SessionStore, service: any GateService, memory: URL,
    runs: any RunOwnership, version: AppVersion?,
    forget: @escaping @Sendable () async -> Bool
  ) {
    self.sessions = sessions
    self.service = service
    self.memory = GateMemory(file: memory)
    oldest = OldestVersion(file: memory.appendingPathExtension("version"), version: version)
    owner = KeptWord(file: memory.appendingPathExtension("owner"))
    self.forget = forget
    self.runs = runs
    drafts = Drafts { await (try? sessions.token()) != nil }
  }

  /// What is drawn at the root: the app, while a form in it draws `screen`.
  public var base: Screen {
    drafts.isCovering ? .home : screen
  }

  /// The app has a window. Its loop is held here and not by the window: iOS may
  /// take that away and make another, and the changes can be listened to once.
  public func startLoop() {
    if loop == nil {
      loop = Task { await run() }
    }
  }

  /// Runs for as long as the app does. A change of who is signed in is acted on
  /// at once, also while the server has not answered what was asked before it.
  func run() async {
    await withDiscardingTaskGroup { group in
      if let question = await begin() {
        group.addTask { await self.ask(question) }
      }
      for await change in sessions.changes {
        if let question = await changed(to: change) {
          group.addTask { await self.ask(question) }
        }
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
    case .starting: await start()
    case .logIn, .logInAgain, .update: await askVersion()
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

  /// Throws where the runner is still signed in, who can press again.
  public func signOut() async throws {
    let asked = era
    do {
      // Their runs go first: one cut short is then still signed in, and is
      // never taken for a session that ended.
      try await runs.forgetAll()
      try await service.signOut()
    } catch {
      await showRunsAgain(asked)
      throw error
    }
  }

  private func start() async {
    if let question = await begin() {
      await ask(question)
    }
  }

  private func ask(_ question: Question) async {
    switch question {
    case .gate: await askGate()
    case .version: await askVersion()
    }
  }

  /// Everything a start does that needs no signal. What the gate last said shows
  /// while it is asked again.
  private func begin() async -> Question? {
    // Read before whose it is. One that is out of date only sends nothing.
    let turn = await sessions.turn
    let token: SessionToken?
    let account: Account?
    do {
      token = try await sessions.token()
      account = try await sessions.account()
    } catch {
      // The phone has not been unlocked since it restarted. Nothing is known
      // until then, and sign-in is never shown for it.
      return nil
    }
    // With nobody signed in this also finishes a sign-out the app was closed
    // in the middle of.
    guard token != nil else { return await changed(to: .signedOut) }
    // With no owner written down, what is here may be anyone's.
    guard owner.read() == account?.id else {
      return await startOver(as: .signedIn, at: turn, isSomeoneElse: true)
    }
    drafts.belong(to: turn)
    let question = questionForRunner()
    if screen == .starting, let last = memory.read() {
      screen = last
    }
    return question
  }

  private func changed(to state: SessionState) async -> Question? {
    if state == .expired, keepsForm, let account = try? await sessions.account() {
      settled = asks
      screen = .logInAgain(account)
      return nil
    }
    let turn = await sessions.turn
    if state == .signedIn, await isSameRunner() {
      return carryOn(at: turn)
    }
    let isSomeoneElse = state == .signedIn && screen.isLoggingInAgain
    return await startOver(as: state, at: turn, isSomeoneElse: isSomeoneElse)
  }

  /// Removes what the runner before left. `isSomeoneElse` is a runner who came
  /// in with no sign-out between, so the runs are not hidden yet.
  private func startOver(
    as state: SessionState, at turn: Int, isSomeoneElse: Bool
  ) async -> Question? {
    era += 1
    drafts.abandon()
    drafts.belong(to: turn)
    toldRunner = nil
    settled = asks
    isPageOpen = false
    screen = .starting
    memory.forget()
    let isAllGone = await forget()
    if isSomeoneElse, await (try? runs.hide()) == nil {
      // The runs of the runner before are still in sight, so nobody goes in.
      _ = try? await sessions.signOut()
      return nil
    }
    if state == .signedIn {
      // What is kept from now on is theirs. With something left of the runner
      // before, no owner is written down, so the next start removes it.
      let account = try? await sessions.account()
      owner.keep(isAllGone ? account?.id : nil)
      return questionForRunner()
    }
    owner.forget()
    try? await sessions.forgetAccount()
    return await showLogIn()
  }

  private func isSameRunner() async -> Bool {
    guard case let .logInAgain(before) = screen else { return false }
    return await (try? sessions.account())?.id == before.id
  }

  /// The runner logged in again over what they typed. Nothing of theirs was
  /// removed, and what they had sent is sent again.
  private func carryOn(at turn: Int) -> Question {
    drafts.belong(to: turn)
    screen = .home
    let question = questionForRunner()
    drafts.loggedInAgain()
    return question
  }

  private var keepsForm: Bool {
    drafts.isHeld || drafts.isCovering
  }

  private func questionForRunner() -> Question {
    guard oldest.isTooOld else { return .gate }
    screen = .update
    return .version
  }

  /// The runs are hidden before anyone can sign in. Where they cannot be, the
  /// phone has not been unlocked, and it is all asked again at the front.
  private func showLogIn() async -> Question? {
    let asked = era
    do {
      try await runs.hide()
    } catch {
      return nil
    }
    guard asked == era else { return nil }
    screen = oldest.isTooOld ? .update : .logIn
    return .version
  }

  /// Three questions, and none waits for another: the app shows before the
  /// version is known, and stops when it turns out too old.
  private func askGate() async {
    asks += 1
    let ask = asks
    async let told: Void = tellRuns(era)
    async let versionAsked: Void = askVersion()
    do {
      let unfinished = try await service.unfinished()
      if ask > settled {
        settled = ask
        memory.keep(unfinished)
        show(unfinished)
      }
    } catch {
      await noAnswer(ask)
    }
    _ = await (told, versionAsked)
  }

  /// With no answer the runner stays where they are. With nothing shown yet
  /// that is the app, unless what failed is the session itself.
  private func noAnswer(_ ask: Int) async {
    guard await (try? sessions.token()) != nil, ask > settled, screen == .starting else { return }
    show(nil)
  }

  /// The version is the phone's, so the answer holds whoever has signed in
  /// since.
  private func askVersion() async {
    do {
      try await oldest.said(service.oldestVersion())
    } catch {
      // What the server last said still holds.
    }
    // An open page is not closed on the runner. It is asked again after it, and
    // after logging in again.
    if oldest.isTooOld, !isPageOpen, !screen.isLoggingInAgain {
      screen = .update
    } else if !oldest.isTooOld, screen == .update {
      screen = keepsForm ? .home : .starting
      await start()
    }
  }

  /// Forgetting hides the runs first, so what is left of them is shown again
  /// to a runner who stayed. It needs no signal: whose they are is known.
  private func showRunsAgain(_ asked: Int) async {
    guard asked == era, let runner = toldRunner else { return }
    toldRunner = nil
    await tell(runner, asked)
  }

  /// The runs stay as they are until the server has said whose they are. It is
  /// asked again with the gate until it has.
  private func tellRuns(_ asked: Int) async {
    guard toldRunner == nil, let runner = try? await service.runner() else { return }
    await tell(runner, asked)
  }

  private func tell(_ runner: String, _ asked: Int) async {
    guard asked == era, await (try? runs.signedIn(as: runner)) != nil, asked == era else { return }
    toldRunner = runner
  }

  private func show(_ unfinished: Unfinished?) {
    guard !oldest.isTooOld else { return }
    screen = unfinished.map(Screen.finishFirst) ?? .home
  }
}

private extension GateService {
  /// What the runner has to finish first, if anything.
  func unfinished() async throws -> Unfinished? {
    switch try await accountGate() {
    case .leaving: .leaving
    case .needsTerms: .terms
    case .needsHandle, .renamed: .username
    case .open: try await needsOnboarding() ? .setUp : nil
    }
  }
}

private extension RootModel.Screen {
  /// How it is laid over a form that holds something.
  func cover(isHeld: Bool) -> Drafts.Cover? {
    switch self {
    case .logInAgain: .logIn
    case .finishFirst, .update: isHeld ? .gate : nil
    case .home, .logIn, .starting: nil
    }
  }

  var isLoggingInAgain: Bool {
    if case .logInAgain = self {
      true
    } else {
      false
    }
  }
}
