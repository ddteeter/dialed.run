public import SwiftUI
import DialedDesignCore
import DialedDomain

/// The page before iOS asks for a permission: what is asked for, and why. It
/// has one way on, which leads to the system's question, and no way to skip
/// (iOS-1 item 10f).
public struct PermissionPrimer<Reasons: View>: View {
  private let title: String
  private let goOn: () -> Void
  private let reasons: Reasons

  public init(
    _ title: String, goOn: @escaping () -> Void, @ViewBuilder reasons: () -> Reasons
  ) {
    self.title = title
    self.goOn = goOn
    self.reasons = reasons()
  }

  public var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: Space.step5) {
        Heading(Forms(title), .screen)
        reasons
      }
      .padding(Space.step5)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .safeAreaInset(edge: .bottom) {
      SubmitButton(ButtonWords(.action(.goOn), working: .action(.goOn)), isSending: false, action: goOn)
        .padding(Space.step5)
        .background(.role(.ground))
    }
    .ground(.page)
  }
}
