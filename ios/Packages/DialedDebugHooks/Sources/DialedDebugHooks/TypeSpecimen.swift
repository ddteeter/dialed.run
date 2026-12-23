#if DEBUG
  import DialedDesignCore
  import DialedDesignSystem
  import SwiftUI

  /// Every type and mono step, and every weight of the text family.
  struct TypeSpecimen: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
      ScrollView {
        VStack(alignment: .leading, spacing: Space.step4) {
          ForEach(TypeStep.all, id: \.name) { step in
            Text(verbatim: "\(step.name) 41° [8.1 mi]").typeStep(step)
          }
          Text(verbatim: "semibold wraps onto a second line at body size").typeStep(.body, .semibold)
          Text(verbatim: "bold wraps onto a second line at the body size").typeStep(.body, .bold)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Space.step4)
      }
      // A test waits for the theme it asked for.
      .accessibilityIdentifier(scheme == .dark ? "type.dark" : "type.light")
    }
  }
#endif
