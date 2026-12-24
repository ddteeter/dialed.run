/// Which of the contract's two columns the page is drawn in.
public enum Theme: CaseIterable, Sendable {
  case light
  case dark

  var flipped: Theme {
    self == .light ? .dark : .light
  }
}

/// The ground a block sits on. Nothing nests one block in another.
public enum Ground: CaseIterable, Sendable {
  /// The page itself.
  case page
  /// An inverted block. A dark page has nothing darker to turn to, so there it
  /// is a panel with an edge (R50·143.1).
  case ink
  /// A row while it is pressed, which does invert on both pages.
  case press
  /// A sheet over the page: the page's own column on a panel.
  case sheet
  /// Paper on both pages: the hi-viz card (R58·305).
  case paper

  public func surface(on page: Theme) -> Surface {
    switch self {
    case .page: Surface(column: page, fill: .ground, edge: nil)
    case .ink where page == .dark: Surface(column: .dark, fill: .panel, edge: .hairline)
    case .ink: Surface(column: .dark, fill: .ground, edge: nil)
    case .press: Surface(column: page.flipped, fill: .ground, edge: nil)
    case .sheet: Surface(column: page, fill: .panel, edge: nil)
    case .paper: Surface(column: .light, fill: .ground, edge: nil)
    }
  }
}

/// A ground as one page draws it: what each role is on it.
public struct Surface: Equatable, Sendable {
  let column: Theme
  let fill: Role
  /// The line round it, where the fill alone would not show.
  public let edge: Role?

  public func color(_ role: Role) -> HexColor {
    let drawn = role == .ground ? fill : role
    return column == .light ? drawn.light : drawn.dark
  }

  /// The shadow of something lifted off it. A dark one shows no shadow, and
  /// takes `liftEdge` in its place (R56·246b).
  public var lift: Shadow? {
    column == .light ? .lift : nil
  }

  public var liftEdge: Role? {
    column == .light ? nil : .hairline2
  }
}
