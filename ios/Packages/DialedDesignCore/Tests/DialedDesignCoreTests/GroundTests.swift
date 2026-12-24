@testable import DialedDesignCore
import Foundation
import Testing

/// Which column and fill each ground takes, and the contrast floors on every
/// one of them (DES-07; the floors are `test/ui/contrast.dom.test.tsx`'s).
struct GroundTests {
  private static let surfaces = Ground.allCases.flatMap { ground in
    Theme.allCases.map { ground.surface(on: $0) }
  }

  @Test(arguments: [
    (Ground.page, Theme.light, Surface(column: .light, fill: .ground, edge: nil)),
    (.page, .dark, Surface(column: .dark, fill: .ground, edge: nil)),
    (.ink, .light, Surface(column: .dark, fill: .ground, edge: nil)),
    (.ink, .dark, Surface(column: .dark, fill: .panel, edge: .hairline)),
    (.press, .light, Surface(column: .dark, fill: .ground, edge: nil)),
    (.press, .dark, Surface(column: .light, fill: .ground, edge: nil)),
    (.sheet, .light, Surface(column: .light, fill: .panel, edge: nil)),
    (.sheet, .dark, Surface(column: .dark, fill: .panel, edge: nil)),
    (.paper, .light, Surface(column: .light, fill: .ground, edge: nil)),
    (.paper, .dark, Surface(column: .light, fill: .ground, edge: nil))
  ])
  func `a ground is the web's on each page`(ground: Ground, page: Theme, surface: Surface) {
    #expect(ground.surface(on: page) == surface)
  }

  @Test func `a role is its column's value, and the ground is the fill`() {
    for surface in Self.surfaces {
      for role in Role.all where role != .ground {
        #expect(surface.color(role) == (surface.column == .light ? role.light : role.dark))
      }
      #expect(surface.color(.ground) == surface.color(surface.fill == .panel ? .panel : .ground))
    }
    #expect(Ground.page.surface(on: .light).color(.ground) == Role.ground.light)
    #expect(Ground.ink.surface(on: .light).color(.ground) == Role.ground.dark)
    #expect(Ground.ink.surface(on: .dark).color(.ground) == Role.panel.dark)
  }

  @Test func `paper lifts with a shadow, and a dark column with an edge`() {
    #expect(Ground.paper.surface(on: .dark).lift == .lift)
    #expect(Ground.paper.surface(on: .dark).liftEdge == nil)
    #expect(Ground.page.surface(on: .dark).lift == nil)
    #expect(Ground.page.surface(on: .dark).liftEdge == .hairline2)
  }

  @Test(arguments: surfaces)
  func `body text clears 4.5 to 1`(surface: Surface) {
    for text in [Role.ink, .quiet, .coldText, .dialedText] {
      for ground in [Role.ground, .panel, .tint, .unread] {
        // Cold text never sits on the unread tint (R50·142).
        if text == .coldText, ground == .unread {
          continue
        }
        #expect(contrast(text, ground, surface) >= 4.5, "\(text.name) on \(ground.name)")
      }
    }
    for ground in [Role.ground, .panel] {
      #expect(contrast(.label, ground, surface) >= 4.5, "label on \(ground.name)")
    }
  }

  @Test(arguments: surfaces)
  func `text on an accent clears 4.5 to 1`(surface: Surface) {
    for accent in [Role.action, .actionHover, .failure, .teal] {
      #expect(contrast(.accentInk, accent, surface) >= 4.5, "\(accent.name)")
    }
    #expect(contrast(.ground, .inkHover, surface) >= 4.5)
  }

  @Test func `the ratio is WCAG's`() {
    #expect(abs(ratio(HexColor(0xFFFFFF), HexColor(0x000000)) - 21) < 0.001)
    // The hex round 13 retired for failing.
    #expect(ratio(HexColor(0x009F8C), Role.ground.light) < 4.5)
  }

  private func contrast(_ text: Role, _ ground: Role, _ surface: Surface) -> Double {
    ratio(surface.color(text), surface.color(ground))
  }

  private func ratio(_ one: HexColor, _ other: HexColor) -> Double {
    let lights = [luminance(one), luminance(other)].sorted()
    return (lights[1] + 0.05) / (lights[0] + 0.05)
  }

  private func luminance(_ color: HexColor) -> Double {
    let linear = [color.red, color.green, color.blue].map { part in
      part <= 0.04045 ? part / 12.92 : pow((part + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
  }
}
