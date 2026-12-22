#if DEBUG
  import DialedDesignCore
  import DialedDesignSystem
  import SwiftUI

  /// Every glyph at 20 points, one at each line width, and the images the
  /// system draws in its own bars.
  struct IconSpecimen: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
      TabView {
        Tab("Feed", image: "feed") { glyphs }
        Tab("Closet", image: "closet") { EmptyView() }
        Tab("Call", image: "call") { EmptyView() }
        Tab("You", image: "profile") { EmptyView() }
      }
      .tint(Color("AccentColor"))
    }

    private var glyphs: some View {
      NavigationStack {
        ScrollView {
          HStack(spacing: Space.step4) {
            Icon(.feed, size: 16)
            Icon(.feed, size: 24)
            Icon(.feed, size: 28)
            Icon(.feed, size: 60)
          }
          LazyVGrid(columns: [GridItem(.adaptive(minimum: 64))], spacing: Space.step3) {
            ForEach(Glyph.all, id: \.name) { glyph in
              VStack(spacing: Space.step1) {
                Icon(glyph)
                Text(verbatim: glyph.name).typeStep(.micro)
              }
            }
          }
          .padding(Space.step2)
        }
        .ground(.page)
        // A test waits for the theme it asked for.
        .accessibilityIdentifier(scheme == .dark ? "icon.dark" : "icon.light")
        .toolbar {
          Button {} label: { Label("Log a run", image: "add") }
          Button {} label: { Label("Notifications", image: "bell") }
        }
      }
    }
  }
#endif
