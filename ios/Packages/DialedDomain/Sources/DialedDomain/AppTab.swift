/// The tab bar's four places, in its order. Logging a run is a task laid over
/// any of them, so it is not one (iOS-1 item 7a).
public enum AppTab: String, CaseIterable, Sendable {
  case feed
  case closet
  case call
  case you

  public var name: CopyKey {
    switch self {
    case .feed: .shell(.tabFeed)
    case .closet: .shell(.tabCloset)
    case .call: .shell(.tabCall)
    case .you: .shell(.tabYou)
    }
  }
}
