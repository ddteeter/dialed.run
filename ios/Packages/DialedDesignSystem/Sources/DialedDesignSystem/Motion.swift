public import DialedDesignCore
public import SwiftUI

public extension EnvironmentValues {
  /// Motion as if Reduce Motion is on. A test run asks for it in a Debug
  /// build, since nothing else can turn the setting on in a simulator.
  @Entry var forcesReducedMotion = false
}

extension EnvironmentValues {
  /// Whether this runner sees less motion: the one value a move reads.
  var isMotionReduced: Bool {
    accessibilityReduceMotion || forcesReducedMotion
  }
}

/// The only way brand content moves. The system's own animations are springs,
/// which the brand does not have.
public extension View {
  /// Colour and fill change in place when the value does. Nothing moves, so it
  /// is the same with Reduce Motion on.
  func flips(with value: some Equatable) -> some View {
    animation(Animation(MotionPlan(.flip, isReduced: false)), value: value)
  }

  /// Content finds its new place when the value changes.
  func moves(_ move: Move = .shift, with value: some Equatable) -> some View {
    modifier(Moves(move: move, value: value))
  }

  /// A number turns over to its new value, as a meter does. With Reduce Motion
  /// on it swaps at once (iOS-1 item 7h).
  func rolls(with value: Int) -> some View {
    modifier(Rolls(value: value))
  }

  /// The one waiting device: brackets fading there and back. The label beside
  /// them holds still.
  func breathes(_ isWaiting: Bool = true) -> some View {
    modifier(Breathes(isWaiting: isWaiting))
  }

  /// The phone's answer to an event, each time the value changes.
  func haptic(_ event: HapticEvent, with value: some Equatable) -> some View {
    sensoryFeedback(trigger: value) { _, _ in SensoryFeedback(event.feedback) }
  }
}

public extension Transition where Self == Arrival {
  /// Comes in from an edge and leaves by it, faster.
  static func arrival(from edge: Edge) -> Arrival {
    Arrival(edge: edge)
  }
}

/// An element that comes in from an edge. It travels a short way and fades,
/// and with Reduce Motion on only fades.
public struct Arrival: Transition {
  let edge: Edge

  public func body(content: Content, phase: TransitionPhase) -> some View {
    content.modifier(ArrivalPhase(edge: edge, phase: phase))
  }
}

private struct ArrivalPhase: ViewModifier {
  @Environment(\.isMotionReduced) private var isReduced
  let edge: Edge
  let phase: TransitionPhase

  func body(content: Content) -> some View {
    let plan = MotionPlan(
      phase == .didDisappear ? .leave : .arrive, travel: MotionTravel.element, isReduced: isReduced
    )
    content
      .opacity(phase.isIdentity ? 1 : 0)
      .offset(phase.isIdentity ? .zero : offset(plan.travel))
      .animation(Animation(plan), value: phase)
  }

  private func offset(_ travel: Double) -> CGSize {
    switch edge {
    case .top: CGSize(width: 0, height: -travel)
    case .bottom: CGSize(width: 0, height: travel)
    case .leading: CGSize(width: -travel, height: 0)
    case .trailing: CGSize(width: travel, height: 0)
    }
  }
}

private struct Moves<Value: Equatable>: ViewModifier {
  @Environment(\.isMotionReduced) private var isReduced
  let move: Move
  let value: Value

  func body(content: Content) -> some View {
    let plan = MotionPlan(move, isReduced: isReduced)
    content
      .animation(plan.isFade ? nil : Animation(plan), value: value)
      .phaseAnimator(plan.isFade ? [1.0, 0, 1] : [1.0], trigger: value) { view, opacity in
        view.opacity(opacity)
      } animation: { opacity in
        // It is gone at once in its old place, and fades in at its new one.
        opacity == 0 ? nil : Animation(plan)
      }
  }
}

private struct Rolls: ViewModifier {
  @Environment(\.isMotionReduced) private var isReduced
  let value: Int

  func body(content: Content) -> some View {
    content
      .contentTransition(isReduced ? .identity : .numericText(value: Double(value)))
      .animation(isReduced ? nil : Animation(MotionPlan(.arrive, isReduced: false)), value: value)
  }
}

private struct Breathes: ViewModifier {
  @Environment(\.isMotionReduced) private var isReduced
  let isWaiting: Bool

  func body(content: Content) -> some View {
    let loop = Breathe.loop
    let phases = isWaiting && !isReduced ? [loop.highOpacity, loop.lowOpacity] : [loop.highOpacity]
    content.phaseAnimator(phases) { view, opacity in
      view.opacity(opacity)
    } animation: { _ in
      .linear(duration: loop.cycle / 2)
    }
  }
}

private extension Animation {
  init(_ plan: MotionPlan) {
    let curve = plan.curve
    self = .timingCurve(curve.startX, curve.startY, curve.endX, curve.endY, duration: plan.seconds)
  }
}

private extension SensoryFeedback {
  /// Nothing for an event the contract keeps silent.
  init?(_ feedback: HapticEvent.Feedback) {
    switch feedback {
    case .selection: self = .selection
    case .success: self = .success
    case .silent: return nil
    }
  }
}
