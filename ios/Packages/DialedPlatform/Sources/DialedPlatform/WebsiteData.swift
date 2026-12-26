/// What the browser sheet keeps of the website: its cookies and its caches.
public protocol WebsiteData: Sendable {
  /// Removes all of it.
  @MainActor func clear() async
}
