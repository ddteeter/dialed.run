public import DialedDesignCore
public import SwiftUI

/// A role as a style: `.foregroundStyle(.role(.muted))`. It is drawn for the
/// ground it sits on and the page's theme, so no view asks which it is on.
public struct RoleStyle: ShapeStyle {
  nonisolated let role: Role

  public nonisolated func resolve(in environment: EnvironmentValues) -> Color.Resolved {
    environment.surface.color(role).resolved
  }
}

public extension ShapeStyle where Self == RoleStyle {
  static func role(_ role: Role) -> RoleStyle {
    RoleStyle(role: role)
  }
}

public extension View {
  /// Puts the view on a ground: its fill, its edge where it needs one, and
  /// every role inside it. The fill runs under the bars it touches.
  func ground(_ ground: Ground) -> some View {
    modifier(OnGround(ground: ground, shape: Rectangle(), bleeds: .all))
  }

  /// A ground in a shape of its own, such as a card.
  func ground(_ ground: Ground, in shape: some InsettableShape) -> some View {
    modifier(OnGround(ground: ground, shape: shape, bleeds: []))
  }

  /// Lifts a floating surface off the page: a shadow on paper, an edge on a
  /// dark column.
  func lifted(in shape: some InsettableShape) -> some View {
    modifier(Lifted(shape: shape))
  }
}

private struct OnGround<Outline: InsettableShape>: ViewModifier {
  @Environment(\.colorScheme) private var scheme
  let ground: Ground
  let shape: Outline
  let bleeds: Edge.Set

  func body(content: Content) -> some View {
    content
      .foregroundStyle(.role(.ink))
      .background { shape.fill(.role(.ground)).ignoresSafeArea(edges: bleeds) }
      .overlay {
        if let edge = ground.surface(on: Theme(scheme)).edge {
          shape.strokeBorder(.role(edge)).allowsHitTesting(false)
        }
      }
      .environment(\.ground, ground)
  }
}

private struct Lifted<Outline: InsettableShape>: ViewModifier {
  @Environment(\.surface) private var surface
  let shape: Outline

  func body(content: Content) -> some View {
    content
      .overlay {
        if let edge = surface.liftEdge {
          shape.strokeBorder(.role(edge)).allowsHitTesting(false)
        }
      }
      .shadow(
        color: surface.lift.map { Color($0.color.resolved).opacity($0.opacity) } ?? .clear,
        // CSS writes a blur twice as wide as the radius that draws it.
        radius: (surface.lift?.blur ?? 0) / 2,
        x: surface.lift?.offsetX ?? 0,
        y: surface.lift?.offsetY ?? 0
      )
  }
}

private nonisolated extension EnvironmentValues {
  @Entry var ground = Ground.page

  var surface: Surface {
    ground.surface(on: Theme(colorScheme))
  }
}

private nonisolated extension Theme {
  init(_ scheme: ColorScheme) {
    self = scheme == .dark ? .dark : .light
  }
}

private nonisolated extension HexColor {
  var resolved: Color.Resolved {
    Color.Resolved(red: Float(red), green: Float(green), blue: Float(blue))
  }
}
