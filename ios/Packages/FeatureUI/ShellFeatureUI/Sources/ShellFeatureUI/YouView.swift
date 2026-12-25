public import Shell
public import SwiftUI
import DialedDesignCore
import DialedDesignSystem
import DialedDomain

/// The You tab: what the website has of the runner's, and Sign out (iOS-2 item
/// 11).
public struct YouView: View {
  private let model: HomeModel

  public init(model: HomeModel) {
    self.model = model
  }

  public var body: some View {
    Screen(.you, .tabRoot(Forms(AppTab.you.name.text))) {
      ListSection(Forms(CopyKey.you(.onTheWebsite).text), WebsiteRow.allCases, style: .ruled) { row in
        WebRow(row.name, row.what) { model.open(row) }
      }
      ListSection(Forms(CopyKey.you(.signOut).text), [ThisPhone()], style: .ruled) { _ in
        ControlAction(model.signingOut, ifItFails: .you(.stillSignedIn), run: signOut) {
          ActionRow(
            .you(.thisPhone), ButtonWords(.you(.signOut), working: .you(.signingOut)),
            isWorking: model.signingOut.isSending, action: signOut
          )
        }
      }
    }
  }

  private func signOut() {
    Task { await model.signOut() }
  }
}

/// The one thing that can be signed out until the API can end every session.
private struct ThisPhone: Identifiable {
  let id = 0
}
