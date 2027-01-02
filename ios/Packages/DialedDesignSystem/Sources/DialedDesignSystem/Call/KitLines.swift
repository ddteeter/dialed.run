public import DialedDomain
public import SwiftUI
import DialedDesignCore

/// One piece of a kit, and the runs that speak for it.
public struct KitLine: Identifiable, Sendable {
  public let id: String
  let name: String?
  let line: Forms

  public init(id: String, _ name: String?, line: Forms) {
    self.id = id
    self.name = name
    self.line = line
  }
}

/// A kit, one ruled row to a piece. Each is one stop: its name, then its runs.
public struct KitLines: View {
  private let lines: [KitLine]

  public init(_ lines: [KitLine]) {
    self.lines = lines
  }

  public var body: some View {
    if !lines.isEmpty {
      VStack(alignment: .leading, spacing: Space.step3) {
        ForEach(lines) { line in
          Rule()
          VStack(alignment: .leading, spacing: Space.step1) {
            if let name = line.name {
              Text(verbatim: name)
                .lettered(TypeStep.heading, .ink)
                .multilineTextAlignment(.leading)
            }
            PartedLine(line: line.line)
          }
          .accessibilityElement(children: .combine)
        }
      }
    }
  }
}

/// A measured line, which breaks only between its parts (Round 62, 364.1). A
/// part wider than the row breaks between its own words.
private struct PartedLine: View {
  let line: Forms

  var body: some View {
    WrappingRows(gap: 0) {
      ForEach(Array(line.drawnParts.enumerated()), id: \.offset) { _, part in
        MonoText(Forms(part), .extraSmall, in: .quiet)
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(line.said)
    // One made here is no text until it is told so.
    .accessibilityAddTraits(.isStaticText)
  }
}

/// How the hour feels, then the air, then whose forecast it is.
public struct ReadingLine: View {
  private let feels: Forms
  private let air: Forms

  public init(_ feels: Forms, _ air: Forms) {
    self.feels = feels
    self.air = air
  }

  public var body: some View {
    ViewThatFits(in: .horizontal) {
      HStack(alignment: .firstTextBaseline, spacing: Space.step2) { parts }
      VStack(alignment: .leading, spacing: Space.step1) { parts }
    }
  }

  @ViewBuilder private var parts: some View {
    Text(verbatim: feels.shown)
      .lettered(TypeStep.lead, .ink, .bold)
      .accessibilityLabel(feels.said)
    MonoText(air, .extraSmall, in: .quiet)
    WeatherCredit(.label)
  }
}

/// A small sentence that holds a measure, so it is said another way.
public struct SmallPrint: View {
  private let words: Forms

  public init(_ words: Forms) {
    self.words = words
  }

  public var body: some View {
    Text(verbatim: words.shown)
      .lettered(TypeStep.small, .quiet)
      .multilineTextAlignment(.leading)
      .accessibilityLabel(words.said)
  }
}
