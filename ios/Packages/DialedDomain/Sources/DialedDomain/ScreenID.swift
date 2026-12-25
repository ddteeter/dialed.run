/// Every screen the app can show, by its stable id. Tests, the accessibility
/// coverage file and the router name screens by these cases.
public enum ScreenID: String, CaseIterable, Sendable {
  case placeholder
  case update
  case logIn
  case finishFirst
  case closet
  case feed
  case call
  case you
}
