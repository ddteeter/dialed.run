#if DEBUG
  import SwiftUI

  /// What `DIALED_STUB_SCENARIO=a11y-defects.<defect>` shows: a clean screen,
  /// or the same screen with one accessibility defect
  /// (docs/ios/workplan/05-testing.md, section 5). `HarnessScreenTests` says
  /// which of the harness's checks finds each.
  public enum A11yDefect: String, CaseIterable, Sendable {
    case none
    case contrast
    case unlabelledShape = "unlabelled-shape"
    case unlabelledSymbol = "unlabelled-symbol"
    case smallButton = "small-button"
    case clippedText = "clipped-text"
    case fixedFont = "fixed-font"
    case tappableText = "tappable-text"
    case fakeHeading = "fake-heading"

    init?(scenario: String) {
      let prefix = "a11y-defects."
      guard scenario.hasPrefix(prefix) else { return nil }
      self.init(rawValue: String(scenario.dropFirst(prefix.count)))
    }
  }

  /// Raw SwiftUI on purpose: the design system's primitives refuse most of
  /// these. It is longer than a phone, so a check that does not scroll misses
  /// the defect at its end.
  struct DefectScreen: View {
    let defect: A11yDefect

    var body: some View {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 24) {
          Text(verbatim: "Harness").font(.largeTitle).accessibilityAddTraits(.isHeader)
          ForEach(1 ..< 13) { row in
            Text(verbatim: "Row \(row)").font(.body).frame(minHeight: 60)
          }
          Button {} label: {
            Text(verbatim: "Save").font(.body).frame(minWidth: 60, minHeight: 60)
          }
          planted
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
      }
      .foregroundStyle(.black)
      .background(.white)
      .environment(\.colorScheme, .light)
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("screen.harness")
    }

    @ViewBuilder private var planted: some View {
      switch defect {
      case .none:
        EmptyView()
      case .contrast:
        Text(verbatim: "Faint words").font(.body).foregroundStyle(Color(white: 0.8))
      case .unlabelledShape:
        Button {} label: {
          Circle().fill(.black).frame(width: 60, height: 60)
        }
      case .unlabelledSymbol:
        Button {} label: {
          Image(systemName: "square.and.arrow.up").font(.title).frame(width: 60, height: 60)
        }
      case .smallButton:
        Button {} label: {
          Text(verbatim: "x").font(.caption).frame(width: 14, height: 14)
        }
        .buttonStyle(.plain)
      case .clippedText:
        Text(verbatim: "A line that is too long for the width it was given")
          .font(.body).lineLimit(1).frame(width: 120)
      case .fixedFont:
        Text(verbatim: "Fixed words").font(.system(size: 17))
      case .tappableText:
        Text(verbatim: "Tap these words").font(.body).frame(minHeight: 60).onTapGesture {}
      case .fakeHeading:
        Text(verbatim: "Looks like a heading").font(.title).bold()
      }
    }
  }
#endif
