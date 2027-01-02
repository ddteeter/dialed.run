public import DialedDomain
public import Gates
public import SwiftUI
import DialedDesignCore
import DialedDesignSystem

/// The whole app: the one screen its root says to show. Going from one to
/// another is a cut.
public struct RootView<LogIn: View, LogInAgain: View, FinishFirst: View, Home: View>: View {
  @Environment(\.scenePhase) private var phase
  private let model: RootModel
  private let logIn: () -> LogIn
  private let logInAgain: (Account) -> LogInAgain
  private let finishFirst: (Unfinished) -> FinishFirst
  private let home: () -> Home

  public init(
    model: RootModel, @ViewBuilder logIn: @escaping () -> LogIn,
    @ViewBuilder logInAgain: @escaping (Account) -> LogInAgain,
    @ViewBuilder finishFirst: @escaping (Unfinished) -> FinishFirst,
    @ViewBuilder home: @escaping () -> Home
  ) {
    self.model = model
    self.logIn = logIn
    self.logInAgain = logInAgain
    self.finishFirst = finishFirst
    self.home = home
  }

  public var body: some View {
    draw(model.base)
      .environment(\.drafts, model.drafts)
      .environment(\.draftCover) { AnyView(draw(model.over)) }
      .onAppear { model.startLoop() }
      .onChange(of: phase) { before, _ in
        // The start asks for itself.
        if before == .background {
          Task { await model.askAgain() }
        }
      }
  }

  @ViewBuilder private func draw(_ screen: RootModel.Screen) -> some View {
    switch screen {
    case .starting: Color.clear.ground(.page)
    case .update: UpdateView()
    case .logIn: logIn()
    case let .logInAgain(account): logInAgain(account).id(account.id)
    case let .finishFirst(unfinished): finishFirst(unfinished).id(unfinished)
    case .home: home()
    }
  }
}
