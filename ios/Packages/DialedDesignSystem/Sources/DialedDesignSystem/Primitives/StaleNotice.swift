public import DialedDomain
public import SwiftUI
import DialedDesignCore

/// Why a screen is not showing the server's latest, how old what it shows is,
/// and Try again (iOS-2 item 15). It is said once each time a read fails, and
/// takes no focus: the runner did not ask for anything.
public struct StaleNotice: View {
  @Environment(\.announcer) private var announcer
  private let cause: CopyKey
  private let age: String?
  private let failures: Int
  private let retry: () -> Void

  /// `failures` counts the reads that failed, so that a second one like the
  /// first is said too.
  public init(_ cause: CopyKey, age: String?, failures: Int, retry: @escaping () -> Void) {
    self.cause = cause
    self.age = age
    self.failures = failures
    self.retry = retry
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: Space.step3) {
      VStack(alignment: .leading, spacing: Space.step1) {
        Text(verbatim: cause.text).lettered(TypeStep.body, .ink)
        if let age {
          Text(verbatim: age).lettered(TypeStep.small, .muted)
        }
      }
      .accessibilityElement(children: .combine)
      RetryButton(cause.text, action: retry)
    }
    .padding(Space.step4)
    .frame(maxWidth: .infinity, alignment: .leading)
    .overlay { Rectangle().strokeBorder(.role(.ink)).allowsHitTesting(false) }
    .onChange(of: failures, initial: true) { announcer.say(said) }
  }

  private var said: String {
    [cause.text, age].compactMap(\.self).joined(separator: " ")
  }
}
