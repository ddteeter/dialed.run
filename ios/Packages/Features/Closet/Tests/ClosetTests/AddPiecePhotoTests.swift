@testable import Closet
import DialedAPI
import DialedDesignCore
import DialedDomain
import DialedTestSupport
import Foundation
import Synchronization
import Testing

/// Reads every link at once, and adds every piece it can reach.
private final class OneAdd: AddPieceService {
  let isReachable = Mutex(true)
  let adds = Mutex(0)

  func startLinkRead(_: String) async throws -> LinkRead {
    LinkRead(id: "R1", state: .filled)
  }

  func linkRead(_ id: String) async throws -> LinkRead {
    LinkRead(id: id, state: .filled)
  }

  func addPiece(_: NewPiece, key _: String) async throws -> String {
    guard isReachable.withLock(\.self) else { throw APIFailure.unreachable }
    adds.withLock { $0 += 1 }
    return "P9"
  }
}

/// The photo of a piece that is being added.
@MainActor
final class AddPiecePhotoTests {
  private let service = OneAdd()
  private var sentTo: [String] = []
  /// Whether the photo goes up.
  private var takesPhoto = true
  /// What is looked at while the photo is on its way.
  private var during: () -> Void = {}
  private var landed = 0

  private func send(to piece: String) -> Bool {
    sentTo.append(piece)
    during()
    return takesPhoto
  }

  /// On the form.
  private func opened() async -> AddByLinkModel {
    let model = AddByLinkModel(
      key: "KEY", units: Units(temperature: .celsius, distance: .kilometres), pieces: [],
      service: service, clock: FixedClock(.distantPast), zone: .gmt, wait: { _ in },
      drafts: Drafts { false }, askGate: {},
      photo: AddedPhoto(
        along: { [weak self] in self?.send(to: $0) == true },
        alone: { [weak self] in self?.send(to: $0) == true },
        landed: { [weak self] in self?.landed += 1 }
      )
    )
    await model.submitLink()
    return model
  }

  @Test func `it goes to the piece once that is saved`() async {
    let model = await opened()
    service.isReachable.withLock { $0 = false }
    await model.submit()
    await model.sendOwed()
    #expect(sentTo.isEmpty, "there is no piece yet")
    service.isReachable.withLock { $0 = true }
    await model.submit()
    #expect(sentTo == ["P9"])
    #expect(model.added == "P9" && model.owed == nil)
  }

  @Test func `one that does not go up leaves the piece saved, and is sent again`() async {
    takesPhoto = false
    let model = await opened()
    #expect(model.hasWork)
    #expect(model.closeQuestion?.text == "Discard what you typed?")
    await model.submit()
    #expect(model.owed == "P9" && model.added == nil)
    #expect(!model.hasWork, "the piece is there")
    #expect(model.closeQuestion?.text == "Discard this photo?", "only its photo is not saved")
    #expect(!model.form.isSending)
    await model.sendOwed()
    #expect(model.added == nil)
    takesPhoto = true
    await model.sendOwed()
    #expect(model.added == "P9" && model.closeQuestion == nil)
    #expect(sentTo == ["P9", "P9", "P9"])
    #expect(service.adds.withLock(\.self) == 1)
  }

  @Test func `leaving while the photo is on its way loses no piece`() async {
    let model = await opened()
    var hadWork: [Bool] = []
    var wasSending: [Bool] = []
    var wasHeld: [Bool] = []
    during = { [weak model] in
      hadWork.append(model?.hasWork ?? true)
      wasSending.append(model?.isSending ?? false)
      wasHeld.append(model?.closeQuestion != nil)
    }
    #expect(model.hasWork && !model.isSending)
    await model.submit()
    #expect(hadWork == [false])
    #expect(wasSending == [true])
    #expect(wasHeld == [true], "a session that ends now takes no photo")
    #expect(!model.isSending)
  }

  @Test func `it can be left behind`() async {
    takesPhoto = false
    let model = await opened()
    model.leavePhoto()
    #expect(model.added == nil)
    await model.submit()
    model.leavePhoto()
    #expect(model.added == "P9" && model.closeQuestion == nil)
    #expect(sentTo == ["P9"])
  }

  @Test func `one that Try again sends is said, as one sent at once is`() async {
    let sentence = "Added to your closet."
    let first = await opened()
    await first.submit()
    #expect(first.form.landing?.status == .succeeded(sentence))
    #expect(first.lastWords == nil, "the form says it")
    takesPhoto = false
    let second = await opened()
    await second.submit()
    await second.sendOwed()
    #expect(second.lastWords == nil)
    takesPhoto = true
    await second.sendOwed()
    #expect(second.added == "P9" && second.lastWords == sentence)
  }

  @Test func `nothing is said of a photo left behind, also when it lands`() async {
    takesPhoto = false
    let model = await opened()
    await model.submit()
    takesPhoto = true
    during = { [weak model] in model?.leavePhoto() }
    await model.sendOwed()
    #expect(model.added == "P9" && model.lastWords == nil)
  }

  @Test func `the closet hears of each photo that has gone up`() async {
    takesPhoto = false
    let model = await opened()
    await model.submit()
    #expect(landed == 0)
    takesPhoto = true
    await model.sendOwed()
    #expect(landed == 1)
    await opened().submit()
    #expect(landed == 2)
  }
}
