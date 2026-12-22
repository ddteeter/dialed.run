#if DEBUG
  import DialedDesignCore
  import DialedDesignSystem
  import SwiftUI

  /// Each way brand content moves, played by a button.
  struct MotionSpecimen: View {
    @Environment(\.colorScheme) private var scheme
    @State private var isShown = false
    @State private var rows = ["base", "mid", "shell"]

    var body: some View {
      ScrollView {
        VStack(alignment: .leading, spacing: Space.step4) {
          Button("Play") {
            isShown.toggle()
            rows.reverse()
          }
          .frame(minHeight: Height.target)
          if isShown {
            Text(verbatim: "arrival").typeStep(.body).transition(.arrival(from: .top))
          }
          VStack(alignment: .leading, spacing: Space.step2) {
            ForEach(rows, id: \.self) { Text(verbatim: $0).typeStep(.body) }
          }
          .moves(with: rows)
          Text(verbatim: "flip")
            .typeStep(.body)
            .padding(Space.step2)
            .ground(isShown ? .press : .page)
            .flips(with: isShown)
          Text(verbatim: "[ ]").typeStep(.monoMd).breathes()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Space.step4)
      }
      .ground(.page)
      .haptic(.runLogged, with: isShown)
      // A test waits for the theme it asked for.
      .accessibilityIdentifier(scheme == .dark ? "motion.dark" : "motion.light")
    }
  }
#endif
