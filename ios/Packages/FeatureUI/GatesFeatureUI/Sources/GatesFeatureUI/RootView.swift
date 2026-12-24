public import Gates
public import SwiftUI
import DialedDesignCore
import DialedDesignSystem

/// The whole app: the one screen its root says to show. Going from one to
/// another is a cut.
public struct RootView<LogIn: View, FinishFirst: View, Home: View>: View {
  @Environment(\.scenePhase) private var phase
  private let model: RootModel
  private let logIn: () -> LogIn
  private let finishFirst: (Unfinished) -> FinishFirst
  private let home: () -> Home

  public init(
    model: RootModel, @ViewBuilder logIn: @escaping () -> LogIn,
    @ViewBuilder finishFirst: @escaping (Unfinished) -> FinishFirst,
    @ViewBuilder home: @escaping () -> Home
  ) {
    self.model = model
    self.logIn = logIn
    self.finishFirst = finishFirst
    self.home = home
  }

  public var body: some View {
    screen
      .task { await model.run() }
      .onChange(of: phase) { before, _ in
        // The start asks for itself.
        if before == .background {
          Task { await model.askAgain() }
        }
      }
  }

  @ViewBuilder private var screen: some View {
    switch model.screen {
    case .starting: Color.clear.ground(.page)
    case .update: UpdateView()
    case .logIn: logIn()
    case let .finishFirst(unfinished): finishFirst(unfinished).id(unfinished)
    case .home: home()
    }
  }
}
