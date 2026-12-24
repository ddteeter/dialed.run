public import DialedDesignCore
public import DialedDomain
public import Observation

/// One thing to finish on the website before the app goes on.
@MainActor
@Observable
public final class FinishFirstModel {
  public let screen = ScreenID.finishFirst
  public let unfinished: Unfinished
  /// The page of the website that is open over this screen.
  public var page: WebPage?
  public private(set) var signingOut = ControlModel()

  private let root: RootModel

  public init(_ unfinished: Unfinished, root: RootModel) {
    self.unfinished = unfinished
    self.root = root
  }

  public func open() {
    page = unfinished.page
    root.pageOpened()
  }

  public func pageClosed() async {
    await root.pageClosed()
  }

  public func signOut() async {
    guard signingOut.begin() else { return }
    do {
      try await root.signOut()
      signingOut.finish()
    } catch {
      signingOut.fail(because: CopyKey.auth(.ourEndFailed).text)
    }
  }
}
