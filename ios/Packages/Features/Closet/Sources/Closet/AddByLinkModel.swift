public import DialedDesignCore
public import DialedDomain
public import DialedPlatform
public import Foundation
public import Observation
import DialedAPI

/// What adding a piece asks of the server.
public protocol AddPieceService: Sendable {
  /// Each throws an `APIFailure`, or a `CancellationError`.
  func startLinkRead(_ link: String) async throws -> LinkRead
  func linkRead(_ id: String) async throws -> LinkRead
  func addPiece(_ piece: NewPiece, key: String) async throws -> String
}

/// The first step's one field.
public enum PasteField: String, FormFieldName {
  case link = "url"

  public var label: String {
    CopyKey.addPiece(.pasteLink).text
  }
}

/// How the photo of a piece being added is sent, if one was chosen. Each takes
/// the piece's id, and says whether none is left to send.
@MainActor
public struct AddedPhoto {
  let along: (String) async throws -> Bool
  let alone: (String) async -> Bool
  let landed: () async -> Void

  /// `along` sends it as a part of the add, and throws where the session is
  /// over. `alone` sends it later, for a piece that is saved. `landed` runs
  /// once it has gone up, which may be after the screen closed.
  public init(
    along: @escaping (String) async throws -> Bool, alone: @escaping (String) async -> Bool,
    landed: @escaping () async -> Void
  ) {
    self.along = along
    self.alone = alone
    self.landed = landed
  }
}

/// Add a piece by its link (iOS-2 item 4): paste, then the form, which fills
/// as the page is read. Nothing is checked here first: every refusal is the
/// server's, so the two cannot disagree.
@MainActor
@Observable
public final class AddByLinkModel {
  /// Why the page filled nothing.
  public enum Miss: Equatable, Sendable {
    case unread
    /// The runner is out of reads until then, "8:00 PM tomorrow".
    case noReads(until: String)
  }

  /// How often a read that is still running is asked after, and how many times:
  /// two minutes in all, which is as long as the server takes.
  static let interval = Duration.seconds(2)
  static let asks = 60

  public let screen = ScreenID.addByLink
  public var paste = FormModel<PasteField>()
  public var pasted = ""
  /// Whether the link was taken, and the form is open.
  public private(set) var isFormOpen = false
  public var form = FormModel<GarmentField>()
  /// The piece was added, by its id, and there is nothing left to do here.
  public private(set) var added: String?
  /// The piece was added, by its id, and its photo did not go up.
  public private(set) var owed: String?
  /// What is said as this closes, where no form is there to say it.
  public private(set) var lastWords: String?
  /// The page of the website that is open over this screen.
  public var page: WebPage?
  public let units: Units

  private var fill = LinkFill(GarmentDraft())
  /// Why the page the form opened with filled nothing.
  private var missed: Miss?
  /// The piece in the closet, by its id, whatever comes of its photo.
  private var saved: String?
  /// The runner discarded it, perhaps while it was on its way.
  private var isDiscarded = false
  private var read: LinkRead?
  /// One for each add, sent again with every try, so that none is added twice.
  /// A try after an answer that was lost gets the piece as it was first sent,
  /// also where the form was changed in between.
  private let key: String
  private let pieces: [ClosetPiece]
  private let service: any AddPieceService
  private let clock: any DialedPlatform.Clock
  private let zone: TimeZone
  private let wait: @Sendable (Duration) async throws -> Void
  private let drafts: Drafts
  private let askGate: @MainActor () async -> Void
  private let photo: AddedPhoto

  /// `pieces` are the closet as it is known, in the order they were added.
  /// `wait` is a sleep. What is sent goes through `drafts`, so that a session
  /// that ends loses nothing. `askGate` asks the app's root what is unfinished,
  /// for a refusal that says something is.
  public init(
    key: String, units: Units, pieces: [ClosetPiece], service: any AddPieceService,
    clock: any DialedPlatform.Clock, zone: TimeZone,
    wait: @escaping @Sendable (Duration) async throws -> Void, drafts: Drafts,
    askGate: @escaping @MainActor () async -> Void,
    photo: AddedPhoto
  ) {
    self.key = key
    self.units = units
    self.pieces = pieces
    self.service = service
    self.clock = clock
    self.zone = zone
    self.wait = wait
    self.drafts = drafts
    self.askGate = askGate
    self.photo = photo
  }

  public var draft: GarmentDraft {
    fill.draft
  }

  /// The pieces of the closet most like this one.
  public var already: AlreadyThere {
    AlreadyThere(pieces, like: fill.draft, in: units)
  }

  /// Whether the page is still being read, for the link the form opened with.
  public var isReading: Bool {
    read?.state == .pending && !fill.isRelinked
  }

  /// Why the page filled nothing, for as long as its link is the one in the
  /// form.
  public var miss: Miss? {
    fill.isRelinked ? nil : missed
  }

  /// Whether the piece, or its photo, is on its way.
  public var isSending: Bool {
    form.isSending
  }

  /// Whether there is anything to lose by leaving.
  public var hasWork: Bool {
    saved == nil && (isFormOpen || !pasted.isEmpty)
  }

  /// An answer in the form. Setting one makes it the runner's.
  public subscript<Value: Equatable>(
    _ field: GarmentField, _ place: WritableKeyPath<GarmentDraft, Value>
  ) -> Value {
    get { fill.draft[keyPath: place] }
    set {
      // A field may write back what it was given.
      if newValue != fill.draft[keyPath: place] {
        fill.edit(field, place, newValue)
        form.edited(field)
      }
    }
  }

  /// Whether what a field holds is what the page said.
  public func isFromLink(_ field: GarmentField) -> Bool {
    fill.filled.contains(field)
  }

  /// Whether a field is empty until the page answers.
  public func isWaiting(_ field: GarmentField) -> Bool {
    isReading && fill.isOpen(field)
  }

  /// Continue was pressed.
  public func submitLink() async {
    guard paste.begin() else { return }
    let link = GarmentDraft.address(pasted) ?? ""
    do {
      let read = try await drafts.sending { try await service.startLinkRead(link) }
      self.read = read
      open(link, missing: read.state == .missed ? .unread : nil)
      fill.fill(read.values)
      clearMissIfFilled()
    } catch let failure as APIFailure {
      await show(failure, for: link)
    } catch {
      paste.setAside()
    }
  }

  /// Asks after the page until it is read. It ends with the screen.
  public func waitForPage() async {
    var wasMissed = false
    for _ in 0 ..< Self.asks {
      guard isReading, let id = read?.id, await (try? wait(Self.interval)) != nil else { return }
      // One ask that fails is only that: the next is two seconds away. One that
      // finds the session over waits for Log in, which may take longer.
      guard let latest = try? await drafts.sending({ try await service.linkRead(id) }) else {
        continue
      }
      fill.fill(latest.values)
      // A server that has not heard of the read yet says the same of it, so a
      // miss counts once it is said twice.
      if latest.state == .missed, !wasMissed {
        wasMissed = true
        continue
      }
      read = latest
      if latest.state == .missed {
        missed = .unread
        clearMissIfFilled()
      }
    }
    if isReading {
      giveUp()
    }
  }

  /// Add to closet was pressed.
  public func submit() async {
    guard form.begin() else { return }
    // What the page may still answer is left unsaid, so that its answer shows
    // on the piece when it comes.
    let unanswered = Set(GarmentField.allCases.filter(isWaiting))
    let typist = drafts.typist
    do {
      let piece = fill.draft.piece(unanswered: unanswered)
      let isAllSent = try await drafts.sending { try await send(piece, for: typist) }
      if isAllSent {
        form.succeed(saying: CopyKey.addPiece(.added).text)
        added = saved
        await photo.landed()
      } else {
        form.setAside()
        owed = saved
      }
    } catch let failure as APIFailure {
      await show(failure)
    } catch {
      form.setAside()
      owed = saved
    }
  }

  /// The piece, and then its photo. A piece that is saved is not sent again,
  /// and no photo goes after its runner signed out.
  private func send(_ piece: NewPiece, for typist: Drafts.Typist) async throws -> Bool {
    if isDiscarded {
      throw CancellationError()
    }
    let id: String
    if let saved {
      id = saved
    } else {
      id = try await service.addPiece(piece, key: key)
      saved = id
    }
    if isDiscarded {
      throw CancellationError()
    }
    try drafts.check(typist)
    return try await photo.along(id)
  }

  /// Discard was pressed. What is on its way may still arrive, and nothing is
  /// sent after it.
  public func discard() {
    isDiscarded = true
  }

  /// Sends the photo of a piece that was added without it: Try again was
  /// pressed, or another photo was chosen. Before then there is no piece to
  /// send one to.
  public func sendOwed() async {
    guard let owed, await photo.alone(owed) else { return }
    // Unless Done was pressed meanwhile, which goes on without it.
    if added == nil {
      lastWords = CopyKey.addPiece(.added).text
      added = owed
    }
    await photo.landed()
  }

  /// Done was pressed: the piece stays without its photo.
  public func leavePhoto() {
    added = owed
  }

  private func open(_ link: String, missing miss: Miss?) {
    var draft = GarmentDraft()
    draft.link = link
    fill = LinkFill(draft)
    missed = miss
    paste.setAside()
    isFormOpen = true
  }

  /// A page that said something was not missed.
  private func clearMissIfFilled() {
    if fill.hasFilled {
      missed = nil
    }
  }

  private func giveUp() {
    read = nil
    missed = .unread
    clearMissIfFilled()
  }

  /// A page that cannot be read is no reason to stop: the form opens with the
  /// link kept. Only a link the server will not have stays on this step.
  private func show(_ failure: APIFailure, for link: String) async {
    guard case let .refused(problem) = failure else {
      if failure == .unreachable {
        paste.fail(saying: sentence(for: failure))
      } else {
        open(link, missing: .unread)
      }
      return
    }
    switch problem.code {
    case .rateLimited:
      open(link, missing: .noReads(until: end(of: problem.retryAfter, from: clock.now(), in: zone)))
    case .linkDenied:
      refuseLink(GarmentField.denied)
    case .invalidRequest:
      refuseLink(problem.issues.first?.code ?? "")
    case .accountLeaving, .termsNotAccepted:
      paste.setAside()
      await askGate()
    default:
      open(link, missing: .unread)
    }
  }

  private func refuseLink(_ code: String) {
    paste.refuse(
      [FormIssue(path: [PasteField.link.rawValue], code: code)], otherwise: ""
    ) { _, code in CopyKey.addPiece(GarmentField.whyNot(code)).text }
  }

  private func show(_ failure: APIFailure) async {
    guard case let .refused(problem) = failure else {
      form.fail(saying: sentence(for: failure))
      return
    }
    switch problem.code {
    case .linkDenied:
      refuse([FormIssue(path: [GarmentField.link.rawValue], code: GarmentField.denied)])
    case .invalidRequest:
      refuse(problem.issues.map { FormIssue(path: $0.path, code: $0.code) })
    case .accountLeaving, .termsNotAccepted:
      form.setAside()
      await askGate()
    default:
      form.fail(saying: sentence(for: failure))
    }
  }

  private func refuse(_ issues: [FormIssue]) {
    let sentence = CopyKey.addPiece(.ourEndFailed).text
    form.refuse(issues, otherwise: sentence) { field, code in field.fix(code) ?? sentence }
  }

  private func sentence(for failure: APIFailure) -> String {
    let words: CopyKey =
      failure == .unreachable ? .failure(.connectionDropped) : .addPiece(.ourEndFailed)
    return words.text
  }
}

/// "8:00 PM", or "8:00 PM tomorrow". The wait is a day at most.
private func end(of wait: Duration?, from now: Date, in zone: TimeZone) -> String {
  let end = now.addingTimeInterval(TimeInterval(wait?.components.seconds ?? 0))
  let (today, day) = (day(now, in: zone), day(end, in: zone))
  return today.prose == day.prose
    ? day.clock : CopyKey.addPiece(.tomorrow).text.replacing("{at}", with: day.clock)
}

private func day(_ time: Date, in zone: TimeZone) -> RunDay {
  RunDay(startedAt: time, observedZone: nil, runnerZone: zone.identifier)
}

public extension AddByLinkModel {
  /// What is asked before this goes, where something here is saved nowhere yet:
  /// what `hasWork` asks about, or the photo of a piece that is saved.
  var closeQuestion: CloseQuestion? {
    if added == nil, saved != nil {
      return CloseQuestion(.blur(.discardQuestion))
    }
    return hasWork ? CloseQuestion(.action(.discardQuestion)) : nil
  }
}
