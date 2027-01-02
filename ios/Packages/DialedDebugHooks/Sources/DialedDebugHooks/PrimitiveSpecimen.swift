#if DEBUG
  import DialedDesignCore
  import DialedDesignSystem
  import DialedDomain
  import SwiftUI

  /// Every content primitive, and the announcement that is followed by a move
  /// of focus.
  struct PrimitiveSpecimen: View {
    private struct Piece: Identifiable {
      let id: String
    }

    @Environment(\.colorScheme) private var scheme
    @Environment(\.announcer) private var announcer
    @State private var count = 9
    @State private var isLoading = false
    @State private var failures = 0

    private let sentence = "That didn't save. Check the two fields marked below."
    private let pieces = [Piece(id: "Base layer"), Piece(id: "Shell")]

    var body: some View {
      ScrollView {
        VStack(alignment: .leading, spacing: Space.step5) {
          Wordmark()
          Heading(.shell(.placeholderTitle), .screen).takesFocus(with: failures)
          Heading(Forms("A section"))
          values
          marks
          lists
          actions
        }
        .padding(Space.step5)
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .ground(.page)
      // A test waits for the theme it asked for.
      .accessibilityIdentifier(scheme == .dark ? "primitives.dark" : "primitives.light")
    }

    private var values: some View {
      VStack(alignment: .leading, spacing: Space.step2) {
        MonoText(Forms(shown: "8:20 /mi", said: "8 minutes 20 seconds per mile"))
          .accessibilityIdentifier("specimen.pace")
        MonoText(Forms("@Runner"), keepsCase: true)
        Bracketed(Forms(shown: "38–46°", said: "38 to 46 degrees"), .large)
        Bracketed(Forms("Indoor"))
        RollingDigits(count)
      }
    }

    private var marks: some View {
      VStack(alignment: .leading, spacing: Space.step2) {
        ForEach(Verdict.allCases, id: \.self) { verdict in
          HStack { VerdictMark(verdict); Text(verdict.label).typeStep(.body) }
        }
        ForEach(CoverageLevel.allCases, id: \.self) { level in
          HStack { CoverageMark(level); CoverageMark(level, .key); CoverageMark(level, .cell) }
        }
        Skeleton(.body, width: 120)
      }
    }

    private var lists: some View {
      VStack(alignment: .leading, spacing: Space.step5) {
        ForEach(ListSectionStyle.allCases, id: \.self) { style in
          ListSection(Forms(shown: "Kit · 2", said: "Kit, 2"), pieces, style: style) { piece in
            Text(piece.id).typeStep(.body)
          }
        }
        ListSection(Forms("Absent"), [Piece]()) { Text($0.id) }
        ListSection(Forms("Empty"), [Piece]()) { Text($0.id) } whenEmpty: {
          Text(verbatim: "Nobody. That's normal.").typeStep(.body)
        }
        // At a large text its first part wraps, and leaves room beside it.
        KitLines([
          KitLine(
            id: "1", "Tights",
            line: Forms(
              shown: "NOT ENOUGH [twice] · [2–8°]", said: "Not enough twice, 2 to 8 degrees"
            )
          )
        ])
      }
    }

    private var actions: some View {
      VStack(alignment: .leading, spacing: Space.step2) {
        IconButton(.add, label: .shell(.placeholderTitle)) { count += 1 }
        Button { isLoading.toggle() } label: {
          SlowLabel(Forms(shown: "2h ago", said: "2 hours ago"), isLoading: isLoading)
            .typeStep(.body)
        }
        // The two halves of design 406's check on an iPhone.
        Button {
          announcer.say(sentence)
          failures += 1
        } label: { Text(verbatim: "Check 1").typeStep(.body) }
        Button {
          AccessibilityNotification.Announcement(sentence).post()
          failures += 1
        } label: { Text(verbatim: "Check 2").typeStep(.body) }
      }
    }
  }
#endif
