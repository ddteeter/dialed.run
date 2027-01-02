@testable import Closet
import DialedDesignCore
import DialedDomain
import DialedTestSupport
import Foundation
import Synchronization
import Testing

/// A session that ends while a piece is added by its link (S-12).
@MainActor
final class AddByLinkSessionTests {
  private let service = ToldAdd()
  private let waits = Mutex(0)
  private var photo = AddedPhoto.taken
  /// What happens when the server says the session is over, before the form
  /// asks whether anyone is signed in.
  private var lapsed: @MainActor (Drafts) -> Void = { _ in }
  private lazy var drafts: Drafts = .init { [weak self] in
    self?.lapse()
    return false
  }

  private func lapse() {
    lapsed(drafts)
  }

  private func make() -> AddByLinkModel {
    AddByLinkModel(
      key: "KEY", units: Units(temperature: .celsius, distance: .kilometres), pieces: [],
      service: service, clock: FixedClock(.distantPast), zone: .gmt,
      wait: { [weak self] _ in self?.waits.withLock { $0 += 1 } }, drafts: drafts, askGate: {},
      photo: photo
    )
  }

  /// On the form, its page still being read.
  private func reading() async -> AddByLinkModel {
    service.tell { $0.start = .success(LinkRead(id: "R1", state: .pending)) }
    let model = make()
    await model.submitLink()
    return model
  }

  @Test func `a link sent as the session ends is sent again after logging in`() async {
    let model = make()
    model.pasted = "janji.com/rover"
    service.tell { $0.start = .failure(refusedAdd("AUTH_REQUIRED")) }
    lapsed = { [service] drafts in
      service.tell { $0.start = .success(LinkRead(id: "R1", state: .filled)) }
      drafts.loggedInAgain()
    }
    await model.submitLink()
    #expect(service.state.withLock(\.links) == Array(repeating: "https://janji.com/rover", count: 2))
    #expect(model.isFormOpen && model.miss == nil)
  }

  @Test func `a page is waited for again after logging in, and that ask is not lost`() async {
    let model = await reading()
    service.tell { $0.reads = [.failure(refusedAdd("AUTH_REQUIRED"))] }
    lapsed = { [service] drafts in
      service.tell {
        $0.reads = [.success(LinkRead(id: "R1", state: .filled, values: .init(name: "Rover")))]
      }
      drafts.loggedInAgain()
    }
    await model.waitForPage()
    #expect(service.state.withLock(\.asked) == ["R1", "R1"])
    #expect(waits.withLock { $0 } == 1)
    #expect(model.draft.name == "Rover" && !model.isReading)
  }

  @Test func `a piece sent as the session ends is sent again with its key`() async {
    let model = await reading()
    model[.name, \.name] = "Rover"
    service.tell { $0.add = .failure(refusedAdd("AUTH_REQUIRED")) }
    lapsed = { [service] drafts in
      service.tell { $0.add = .success("P9") }
      drafts.loggedInAgain()
    }
    await model.submit()
    #expect(model.added == "P9")
    let sent = service.state.withLock(\.added)
    #expect(sent.map(\.1) == ["KEY", "KEY"])
    #expect(sent.map(\.0.name) == ["Rover", "Rover"])
  }

  @Test func `a session that ends at the photo sends that again, and not the piece`() async {
    var sentTo: [String] = []
    photo = AddedPhoto(
      along: { piece in
        sentTo.append(piece)
        if sentTo.count == 1 {
          throw refusedAdd("AUTH_REQUIRED")
        }
        return true
      },
      alone: { _ in false }, landed: {}
    )
    lapsed = { $0.loggedInAgain() }
    let model = make()
    await model.submit()
    #expect(service.state.withLock(\.added).count == 1)
    #expect(sentTo == ["P9", "P9"])
    #expect(model.added == "P9")
  }

  @Test func `signing out at the photo keeps what is said of the piece`() async {
    photo = AddedPhoto(along: { _ in throw refusedAdd("AUTH_REQUIRED") }, alone: { _ in false }, landed: {})
    lapsed = { $0.abandon() }
    let model = make()
    await model.submit()
    #expect(model.owed == "P9" && model.added == nil)
    #expect(!model.form.isSending && model.form.landing == nil)
  }

  @Test func `signed out while the piece is on its way, its photo is not sent`() async {
    var sentTo: [String] = []
    photo = AddedPhoto(
      along: { piece in
        sentTo.append(piece)
        return true
      },
      alone: { _ in false }, landed: {}
    )
    let model = make()
    let drafts = drafts
    service.tell { $0.during = { await drafts.abandon() } }
    await model.submit()
    #expect(service.state.withLock(\.added).count == 1)
    #expect(sentTo.isEmpty)
    #expect(model.added == nil && !model.form.isSending)
  }

  @Test func `discarded while the piece is on its way, its photo is not sent`() async {
    var sentTo: [String] = []
    photo = AddedPhoto(
      along: { piece in
        sentTo.append(piece)
        return true
      },
      alone: { _ in false }, landed: {}
    )
    let model = make()
    service.tell { $0.during = { await model.discard() } }
    await model.submit()
    #expect(service.state.withLock(\.added).count == 1)
    #expect(sentTo.isEmpty)
    #expect(model.added == nil && !model.form.isSending)
  }

  @Test func `discarded while Log in is open, nothing is sent again`() async {
    let model = make()
    service.tell { $0.add = .failure(refusedAdd("AUTH_REQUIRED")) }
    lapsed = { [weak model] drafts in
      model?.discard()
      drafts.loggedInAgain()
    }
    await model.submit()
    #expect(service.state.withLock(\.added).count == 1)
    #expect(!model.form.isSending)
  }

  @Test func `signing out instead sends nothing more, and says nothing here`() async {
    let model = make()
    service.tell {
      $0.start = .failure(refusedAdd("AUTH_REQUIRED"))
      $0.add = .failure(refusedAdd("AUTH_REQUIRED"))
    }
    lapsed = { drafts in drafts.abandon() }
    await model.submitLink()
    await model.submit()
    #expect(service.state.withLock(\.links).count == 1)
    #expect(service.state.withLock(\.added).count == 1)
    #expect(!model.paste.isSending && !model.form.isSending && !model.isFormOpen)
    #expect(model.paste.landing == nil && model.form.landing == nil && model.added == nil)
  }
}
