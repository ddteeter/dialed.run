#if DEBUG
  import DialedDesignCore
  import DialedDesignSystem
  import SwiftUI

  /// Every ground, with the text roles that must be readable on it, and a
  /// lifted card.
  struct ColorSpecimen: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
      ScrollView {
        VStack(alignment: .leading, spacing: Space.step4) {
          ForEach(Ground.allCases, id: \.self) { ground in
            roles(on: ground).ground(ground, in: RoundedRectangle(cornerRadius: Radius.card))
          }
          Text(verbatim: "lifted")
            .typeStep(.body)
            .padding(Space.step4)
            .ground(.page, in: RoundedRectangle(cornerRadius: Radius.card))
            .lifted(in: RoundedRectangle(cornerRadius: Radius.card))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Space.step4)
      }
      .ground(.page)
      // A test waits for the theme it asked for.
      .accessibilityIdentifier(scheme == .dark ? "color.dark" : "color.light")
    }

    private func roles(on ground: Ground) -> some View {
      VStack(alignment: .leading, spacing: Space.step1) {
        ForEach([Role.ink, .quiet, .label, .coldText, .dialedText], id: \.name) { role in
          Text(verbatim: "\(role.name) on \(ground)").typeStep(.body).foregroundStyle(.role(role))
        }
        Text(verbatim: "accent on \(ground)")
          .typeStep(.body)
          .foregroundStyle(.role(.accentInk))
          .padding(Space.step2)
          .background(.role(.action))
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(Space.step4)
    }
  }
#endif
