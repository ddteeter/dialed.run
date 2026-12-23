public import DialedDesignCore
public import SwiftUI

/// One of the brand's icons, stroked in the colour of the text around it. It
/// grows with the step of the text beside it and stops where that does
/// (`ICON_SCALING`, iOS-1 item 10l). VoiceOver skips it: what it means is said
/// by the text or the button it belongs to.
public struct Icon: View {
  private let glyph: Glyph
  private let size: Double
  private let step: TypeStep

  /// `size` is in points at the default text size.
  public init(_ glyph: Glyph, size: Double = 20, beside step: TypeStep = .body) {
    self.glyph = glyph
    self.size = size
    self.step = step
  }

  public var body: some View {
    // The cap goes outside, so what reads the text size reads a capped one.
    ScaledIcon(glyph: glyph, size: size, step: step)
      .dynamicTypeSize(...DynamicTypeSize(step.largest))
      .accessibilityHidden(true)
  }
}

private struct ScaledIcon: View {
  @ScaledMetric private var size: Double
  private let glyph: Glyph

  init(glyph: Glyph, size: Double, step: TypeStep) {
    self.glyph = glyph
    _size = ScaledMetric(wrappedValue: size, relativeTo: Font.TextStyle(step.relativeTo))
  }

  var body: some View {
    GlyphShape(glyph: glyph)
      .stroke(style: StrokeStyle(
        lineWidth: Glyph.strokeWidth(atSize: size) * size / Glyph.side,
        lineCap: .square,
        lineJoin: .miter,
        miterLimit: 4
      ))
      .frame(width: size, height: size)
  }
}

private nonisolated struct GlyphShape: Shape {
  let glyph: Glyph

  func path(in rect: CGRect) -> Path {
    // Every glyph is tested to parse, so nothing is drawn only for a glyph
    // that is not the contract's.
    let commands = (try? glyph.commands()) ?? []
    let path = commands.reduce(into: Path()) { path, command in
      switch command {
      case let .move(end): path.move(to: CGPoint(end))
      case let .line(end): path.addLine(to: CGPoint(end))
      case let .curve(first, second, end):
        path.addCurve(to: CGPoint(end), control1: CGPoint(first), control2: CGPoint(second))
      case .close: path.closeSubpath()
      }
    }
    let scale = rect.width / Glyph.side
    return path.applying(CGAffineTransform(scaleX: scale, y: scale))
      .offsetBy(dx: rect.minX, dy: rect.minY)
  }
}

private nonisolated extension CGPoint {
  init(_ point: PathPoint) {
    self.init(x: point.horizontal, y: point.vertical)
  }
}
