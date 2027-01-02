import AuthFeatureUI
import CallFeatureUI
import ClosetFeatureUI
import DialedDebugHooks
import DialedDesignSystem
import DialedDomain
import DialedPlatform
import FeedFeatureUI
import Gates
import GatesFeatureUI
import Log
import LogFeatureUI
import RunsFeatureUI
import Shell
import ShellFeatureUI
import SwiftUI

/// The app's entry point. It holds no logic: `CompositionRoot` builds every
/// dependency, and screens come from the feature packages.
@main
struct DialedApp: App {
  private let root: CompositionRoot
  private let run: (any RunBeingLogged)?
  @Environment(\.scenePhase) private var phase
  @State private var isLogged = false
  @State private var model: RootModel

  init() {
    let root = CompositionRoot(environment: ProcessInfo.processInfo.environment)
    self.root = root
    run = root.debug.runBeingLogged()
    _model = State(initialValue: root.rootModel())
    // Not on a screen: Apple Health also starts the app with none.
    Task {
      await root.lookForRuns()
      let unlocks = NotificationCenter.default
        .notifications(named: UIApplication.protectedDataDidBecomeAvailableNotification)
        .map { _ in () }
      for await _ in unlocks {
        await root.lookForRuns()
      }
    }
  }

  var body: some Scene {
    WindowGroup {
      DebugScreen(root.debug) {
        RootView(model: model) {
          SignInView(model: root.signInModel())
        } logInAgain: { account in
          LogInAgainView(model: root.logInAgainModel(account, root: model))
        } finishFirst: { unfinished in
          FinishFirstView(model: FinishFirstModel(unfinished, root: model))
        } home: {
          home
        }
        .environment(\.website, Website(root.website, door: root.websiteDoor))
      }
    }
  }

  /// The tabs, or the run a debug build was asked to log.
  @ViewBuilder private var home: some View {
    if let run, !isLogged {
      NavigationStack {
        flow(run) { isLogged = true }
      }
    } else {
      VisitedHome(root.homeVisits(root: model)) { visit in
        tabs(from: visit)
      }
      .task(id: phase) {
        if phase == .active {
          await root.owed.keepTrying()
        }
      }
      .task(id: phase) {
        if phase == .active {
          await root.lookForRuns()
        }
      }
    }
  }

  private func tabs(from visit: HomeVisit) -> some View {
    HomeView(model: root.homeModel(visit, root: model)) { tab, home in
      switch tab {
      case .feed:
        FeedView(
          model: root.feedModel(root: model) {
            home.logRun($0)
          } openTheCall: {
            home.tab = .call
          }, pagesClosed: home.pagesClosed, looks: root.looks.ended
        ) { run in
          root.entryModel(run, root: model)
        }
      case .closet:
        ClosetView(model: root.closetModel(root: model)) { piece, units in
          root.pieceModel(piece, in: units, root: model)
        } photoEdit: { piece, page in
          PiecePhotoEditor(root.editingPhoto(of: piece, root: model), on: page)
        } adding: { adding, help in
          AddPieceScreen(
            root.addingPiece(adding, root: model, photoLanded: help.photoLanded), photo: help.photo
          )
        }
      case .call:
        CallScreen(model: root.callModel(root: model), pagesClosed: home.pagesClosed)
      case .you: YouView(model: home)
      }
    } logRun: { home in
      if let runs = root.runEdges {
        let close: () -> Void = {
          Task { await home.closeLogRun() }
          Task { await root.owed.keepTrying() }
        }
        LogRunView(
          model: root.logRunModel(runs), opening: home.runToLog, looks: root.looks.ended,
          close: close
        ) { workout in
          flow(root.storedRun(workout, runs), close: close)
        }
      }
    }
  }

  private func flow(
    _ run: any RunBeingLogged, close: @escaping () -> Void
  ) -> LogRunFlow {
    LogRunFlow(
      root.loggingRun(run, root: model),
      photo: { [root] in try await root.piecePhoto($0, version: $1) }, close: close
    )
  }
}
