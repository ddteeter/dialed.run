public import DialedDesignCore
public import DialedDomain
public import SwiftUI

/// A control that acts at once, with its failure right under it. The kicker
/// names what is still true, such as "Not marked".
public struct ControlAction<Control: View>: View {
  @Environment(\.announcer) private var announcer
  private let model: ControlModel
  private let kicker: CopyKey
  private let run: () -> Void
  private let control: Control

  /// `run` calls `begin()` and sends nothing where that is false. The band's
  /// Try again runs it too.
  public init(
    _ model: ControlModel, ifItFails kicker: CopyKey, run: @escaping () -> Void,
    @ViewBuilder control: () -> Control
  ) {
    self.model = model
    self.kicker = kicker
    self.run = run
    self.control = control()
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: Space.step3) {
      control
      if let failure = model.failure {
        FailureBand(kicker, because: failure.cause) {
          if failure.canRetry {
            RetryButton(failure.cause, action: run)
          }
        }
      }
    }
    // Focus stays on the control.
    .onChange(of: model.failures) {
      if let failure = model.failure {
        announcer.say("\(kicker.text). \(failure.cause)")
      }
    }
  }
}
