public import DialedPlatform
import SafariServices

/// The data of this app's `SFSafariViewController`, behind `WebsiteData`.
public struct SystemWebsiteData: WebsiteData {
  public init() {}

  @MainActor public func clear() async {
    await SFSafariViewController.DataStore.default.clearWebsiteData()
  }
}
