#if DEBUG
  import DialedDesignCore
  import DialedDesignSystem
  import DialedDomain
  import SwiftUI

  /// Photos on a card, in a run's pager and over the whole screen. The second
  /// of three does not load.
  struct PhotoSpecimen: View {
    private struct Opened: Identifiable {
      let id: Int
    }

    private struct NoPhoto: Error {}

    @Environment(\.colorScheme) private var scheme
    @State private var opened: Opened?

    @State private var photos = [
      PhotoItem(id: "wide") { StubPicture.file(width: 400, height: 200) },
      PhotoItem(id: "missing") { throw NoPhoto() },
      PhotoItem(id: "tall") { StubPicture.file(width: 200, height: 400) }
    ]

    var body: some View {
      ScrollView {
        VStack(alignment: .leading, spacing: Space.step5) {
          PhotoPager(photos) { opened = Opened(id: $0) }
          HStack(spacing: Space.step2) {
            ForEach(photos) { PhotoSlot($0, .square) }
          }
          PhotoPager([]) { _ in }
        }
        .padding(Space.step5)
      }
      .ground(.page)
      .accessibilityIdentifier(scheme == .dark ? "photos.dark" : "photos.light")
      .fullScreenCover(item: $opened) { opened in
        PhotoViewer(photos, from: opened.id) { self.opened = nil } foot: { id in
          Button("Remove") { photos.removeAll { $0.id == id } }
        }
      }
    }
  }
#endif
