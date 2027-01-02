public import DialedDomain
public import SwiftUI
import DialedDesignCore

/// What did not happen, why, and the way to try it again. It stays where it is
/// until the next attempt: never a toast, and nothing about it moves.
public struct FailureBand<Actions: View>: View {
  private let kicker: CopyKey
  private let cause: String
  private let actions: Actions

  /// `actions` is empty where pressing again could not work.
  public init(_ kicker: CopyKey, because cause: String, @ViewBuilder actions: () -> Actions) {
    self.kicker = kicker
    self.cause = cause
    self.actions = actions()
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: Space.step3) {
      MonoText(Forms(kicker.text), .extraSmall)
      Text(verbatim: cause).lettered(TypeStep.body, .ink)
      actions
    }
    .padding(Space.step4)
    .frame(maxWidth: .infinity, alignment: .leading)
    .overlay { Rectangle().strokeBorder(.role(.ink)).allowsHitTesting(false) }
  }
}

/// Sends the same values again.
public struct RetryButton: View {
  private let cause: String
  private let isLoading: Bool
  private let action: () -> Void

  /// `cause` is what it retries, said after its name. While its screen
  /// `isLoading`, brackets breathe round its words.
  public init(_ cause: String, isLoading: Bool = false, action: @escaping () -> Void) {
    self.cause = cause
    self.isLoading = isLoading
    self.action = action
  }

  public var body: some View {
    Button(action: action) {
      SlowLabel(Forms(CopyKey.form(.tryAgain).text), isLoading: isLoading, hangs: true)
        .lettered(TypeStep.body, .ground, .bold)
        .padding(.horizontal, Space.step4)
        .padding(.vertical, Space.step2)
        .frame(minHeight: Height.target)
        .background(.role(.ink), in: .capsule)
        .contentShape(.capsule)
    }
    .buttonStyle(.plain)
    .accessibilityHint(cause)
  }
}
