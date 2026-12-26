#if DEBUG
  import DialedDesignCore
  import DialedDesignSystem
  import DialedDomain
  import SwiftUI

  /// The shell with a page in every tab, and each kind of bar.
  struct ShellSpecimen: View {
    @State private var tab = AppTab.feed
    @State private var isLogging = false

    var body: some View {
      AppShell($tab, logRun: { isLogging = true }, page: { tab in
        NavigationStack { root(tab) }
      })
      .fullScreenCover(isPresented: $isLogging) {
        NavigationStack { logging }
      }
    }

    private func root(_ tab: AppTab) -> some View {
      Screen(.placeholder, .tabRoot(Forms(tab.name.text))) {
        NavigationLink("A pushed screen") {
          Screen(.placeholder, .pushed("Run")) {
            // The other theme's colour, as a photo can be, and tall enough to
            // reach from the clock to well under the bar.
            Text(verbatim: "Under the bar")
              .typeStep(.body)
              .frame(maxWidth: .infinity, minHeight: 400)
              .ground(.ink)
            rows
          }
        }
        NavigationLink("A band") {
          Screen(.placeholder, .band) {
            Text(verbatim: "On the band")
              .typeStep(.body)
              .frame(maxWidth: .infinity, minHeight: 240)
              .ground(.ink)
          }
        }
        NavigationLink("Signed out") {
          Screen(.placeholder, .signedOut) { rows }
        }
        rows
      }
    }

    private var logging: some View {
      Screen(.placeholder, .pushed("Log a run")) { rows }
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Cancel", role: .cancel) { isLogging = false }
          }
        }
    }

    private var rows: some View {
      ForEach(1 ..< 31) { row in
        Text(verbatim: "Row \(row)").typeStep(.body)
      }
    }
  }
#endif
