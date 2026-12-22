public import DialedDesignCore
public import DialedDomain
public import SwiftUI

/// Three slots, cold to warm: the filled one's place carries the verdict and
/// its colour repeats it. The word is always beside it, so VoiceOver skips it.
public struct VerdictMark: View {
  @ScaledMetric(relativeTo: .subheadline) private var side = Space.step4
  private let verdict: Verdict

  public init(_ verdict: Verdict) {
    self.verdict = verdict
  }

  public var body: some View {
    HStack(spacing: Space.step1 / 2) {
      ForEach(VerdictSide.allCases, id: \.self) { slot in
        Rectangle()
          .fill(.role(slot == verdict.side ? hue : .ground))
          .strokeBorder(.role(slot == verdict.side ? hue : .hairline2))
          .frame(width: side, height: side)
      }
    }
    .accessibilityHidden(true)
  }

  /// A test holds every verdict's hue to a role, so ink is never drawn.
  private var hue: Role {
    Role.named(verdict.hue.fill) ?? .ink
  }
}

/// How much is known about a band: solid, hatched or an outline, and never a
/// hue, which means a verdict. The level is always in words beside it.
public struct CoverageMark: View {
  public enum Size: CaseIterable, Sendable {
    /// Beside a word.
    case swatch
    /// One band of a strip, as wide as it is given.
    case cell
    /// In a legend.
    case key
  }

  private let level: CoverageLevel
  private let size: Size

  public init(_ level: CoverageLevel, _ size: Size = .swatch) {
    self.level = level
    self.size = size
  }

  public var body: some View {
    fill
      .frame(width: size.width, height: size.height)
      .frame(maxWidth: size.width == nil ? .infinity : nil)
      .accessibilityHidden(true)
  }

  @ViewBuilder private var fill: some View {
    switch level {
    case .covered: Rectangle().fill(.role(.ink))
    case .partial: Hatch().stroke(.role(.ink), lineWidth: Stripes.width).clipped()
    case .unknown: Rectangle().strokeBorder(.role(.ink))
    }
  }
}

private extension CoverageMark.Size {
  var width: CGFloat? {
    switch self {
    case .swatch: Space.step8
    case .cell: nil
    case .key: Space.step3
    }
  }

  var height: Double {
    self == .cell ? Space.step6 + Space.step1 : Space.step3
  }
}

/// The system's one hatch, drawn from the top left corner.
private nonisolated struct Hatch: Shape {
  func path(in rect: CGRect) -> Path {
    Path { path in
      for reach in Stripes.reaches(across: rect.width, down: rect.height) {
        path.move(to: CGPoint(x: rect.minX + reach, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.minX, y: rect.minY + reach))
      }
    }
  }
}
