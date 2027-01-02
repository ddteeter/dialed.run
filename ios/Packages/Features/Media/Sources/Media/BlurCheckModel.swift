public import DialedDomain
public import DialedPlatform
public import Foundation
public import Observation

/// A photo as the library gives it.
public typealias LibraryPhoto = OriginalPhoto

/// Gets a photo's original: from the camera at once, or from the library, which
/// may have to fetch it. Nothing means it is not a picture.
public typealias OriginalLoad = @Sendable () async throws -> OriginalPhoto?

/// "Check the blur" (iOS-2 item 10b): what is covered on one photo, until the
/// runner uses it. What it shows is the very bytes that would be sent.
@MainActor
@Observable
public final class BlurCheckModel {
  /// How the photo is wanted. A photo made for one look is never used for
  /// another.
  public struct Look: Hashable, Sendable {
    let marks: BlurMarks
    let isBlurOn: Bool
  }

  /// What `prepare` has to do next. A view runs it again for each new one.
  public enum Step: Hashable, Sendable {
    /// Reads the photo and looks for faces: the first photo, or a later one.
    case opening(Int)
    case painting(Look)
    case nothing
  }

  private struct Painted {
    let look: Look
    let photo: BlurredPhoto?
  }

  /// The picker is open over the sheet, for another photo.
  public var isPicking = false
  public private(set) var isBlurOn: Bool
  private(set) var shown: BlurredPhoto?
  private var draft: PhotoDraft?
  /// What was covered when the photo opened.
  private var found: BlurMarks?
  private var painted: Painted?
  private var isUnreadable = false
  /// Which photo this is, so that what is learned of one that was replaced is
  /// dropped.
  private var turn = 1
  private var load: OriginalLoad
  private let tools: PhotoTools
  private let preference: any BlurPreference

  public init(
    tools: PhotoTools, preference: any BlurPreference, load: @escaping OriginalLoad
  ) {
    self.tools = tools
    self.preference = preference
    self.load = load
    isBlurOn = preference.isBlurOn()
  }

  public var step: Step {
    if isUnreadable {
      return .nothing
    }
    return look.map(Step.painting) ?? .opening(turn)
  }

  /// Whether the photo is still being read and looked at.
  public var isLooking: Bool {
    draft == nil && !isUnreadable
  }

  /// The photo's width over its height, once it is known.
  public var aspect: Double? {
    draft.map { Double($0.marks.size.width) / Double($0.marks.size.height) }
  }

  /// The latest photo that was made, as a JPEG. It stays on screen while the
  /// next one is made.
  public var picture: Data? {
    shown?.jpeg
  }

  /// Whether the photo can be tapped, and its cells pressed.
  public var takesTaps: Bool {
    isBlurOn && draft != nil
  }

  /// Whether leaving now would lose the runner's work.
  public var hasChanged: Bool {
    draft?.marks != found
  }

  /// Why there is nothing to use.
  public var failure: CopyKey? {
    if isUnreadable {
      return .blur(.notPrepared)
    }
    guard let painted, painted.look == look, painted.photo == nil else { return nil }
    return .blur(isBlurOn ? .notPrepared : .notWithoutBlur)
  }

  /// What is covered, in a sentence. The dots of the wait are drawn and not
  /// said.
  public var sentence: Forms? {
    if isUnreadable {
      return nil
    }
    guard isBlurOn else { return Forms(CopyKey.blur(.off).text) }
    guard let draft else {
      let words = CopyKey.blur(.checking).text
      return Forms(shown: "\(words)…", said: words)
    }
    let faces = draft.marks.marks.count { $0.source == .detected }
    return Forms(CopyKey.blurSummary(
      found: draft.search.count, faces: faces, tapped: draft.marks.marks.count - faces
    ))
  }

  public func isCovered(_ cell: BlurCell) -> Bool {
    draft?.marks.isCovered(cell) ?? false
  }

  public func toggle(_ cell: BlurCell) {
    draft?.marks.toggle(cell)
  }

  /// A tap on the photo, as parts of its width and height from the top left.
  /// With blur off there is nothing to change.
  public func tap(across: Double, down: Double) {
    guard isBlurOn, let size = draft?.marks.size else { return }
    draft?.marks.tap(left: across * Double(size.width), top: down * Double(size.height))
  }

  public func setBlur(_ isOn: Bool) {
    isBlurOn = isOn
    preference.remember(isBlurOn: isOn)
  }

  /// Another photo was picked, in place of this one.
  public func replace(with load: @escaping OriginalLoad) {
    self.load = load
    turn += 1
    draft = nil
    found = nil
    painted = nil
    shown = nil
    isUnreadable = false
  }

  /// Does what `step` says.
  public func prepare() async {
    switch step {
    case .opening: await open()
    case let .painting(look): await paint(look)
    case .nothing: break
    }
  }

  /// The photo as it is wanted now, once it is made. Nothing while the phone
  /// is still looking for faces, or where the photo could not be made.
  public func finished() async -> BlurredPhoto? {
    guard let look else { return nil }
    await paint(look)
    return painted?.look == self.look ? painted?.photo : nil
  }

  private var look: Look? {
    draft.map { Look(marks: $0.marks, isBlurOn: isBlurOn) }
  }

  private func open() async {
    let asked = turn
    do {
      guard let original = try await tools.privately({ try await load() }) else { throw PhotoFailure.unreadable }
      let opened = try await PhotoDraft.open(original, isBlurOn: isBlurOn, with: tools)
      guard asked == turn else { return }
      draft = opened
      found = opened.marks
    } catch is CancellationError {
      // The sheet has gone, or shows another photo.
    } catch {
      if asked == turn {
        isUnreadable = true
      }
    }
  }

  private func paint(_ asked: Look) async {
    guard painted?.look != asked, var draft else { return }
    let photoAsked = turn
    draft.marks = asked.marks
    draft.isBlurOn = asked.isBlurOn
    // Why it could not be made is nothing the runner can act on.
    let photo = try? await draft.finished()
    // Two photos can be covered alike, so the photo is compared too.
    guard photoAsked == turn, asked == look else { return }
    painted = Painted(look: asked, photo: photo)
    shown = photo ?? shown
  }
}

private extension PhotoDraft.Search {
  /// How many faces it found, or nothing where it could not look.
  var count: Int? {
    switch self {
    case let .found(count): count
    case .unavailable: nil
    }
  }
}
