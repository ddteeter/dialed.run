public import Call
public import SwiftUI
import DialedDesignCore
import DialedDesignSystem
import DialedDomain

/// The Call's tab (design 430). Its heading is the answer, so "The Call" is a
/// plain title over it.
public struct CallScreen: View {
  @Environment(\.scenePhase) private var phase
  @State private var model: CallModel
  private let pagesClosed: Int

  /// It keeps the first model it is given for as long as it is on screen.
  /// `pagesClosed` counts the website's pages put away.
  public init(model: CallModel, pagesClosed: Int) {
    _model = State(initialValue: model)
    self.pagesClosed = pagesClosed
  }

  public var body: some View {
    Screen(.call) {
      Words(.call(.title), .title)
      if let notice = model.notice {
        StaleNotice(notice, age: nil, failures: model.failures, isLoading: model.isLoading) {
          Task { await model.reload() }
        }
      }
      switch model.content {
      case .loading: CallSkeleton()
      case .nothing: EmptyView()
      case let .count(count): CountView(count: count)
      case let .call(call):
        CallHeader(model: model, call: call)
        CallAnswerView(
          call: call, isLoading: model.isLoading, picksAnswered: model.picksAnswered
        )
      }
    }
    .task(id: Visit(phase: phase, pagesClosed: pagesClosed)) {
      if phase == .active {
        await model.appear(pagesClosed: pagesClosed)
      }
    }
  }
}

/// What the screen asks again for when it changes.
private struct Visit: Equatable {
  let phase: ScenePhase
  let pagesClosed: Int
}

/// Where the hour, the verb and the kit will be.
private struct CallSkeleton: View {
  var body: some View {
    VStack(alignment: .leading, spacing: Space.step5) {
      Skeleton(.monoSm, width: 200)
      Skeleton(.display)
      ForEach(0 ..< 4, id: \.self) { _ in
        VStack(alignment: .leading, spacing: Space.step2) {
          Skeleton(.heading, width: 180)
          Skeleton(.monoXs, width: 240)
        }
      }
    }
  }
}
