import DialedDomain
import DialedTestSupport
import Foundation
import Shell
import Testing

@MainActor
struct PlaceholderModelTests {
  let start = Date(timeIntervalSince1970: 1_766_275_200)

  @Test func `it shows the placeholder screen and title`() {
    let model = PlaceholderModel(clock: FixedClock(start))
    #expect(model.screen == .placeholder)
    #expect(model.title == .shell(.placeholderTitle))
    #expect(model.firstShown == nil)
  }

  @Test func `it keeps the first appearance only`() {
    let model = PlaceholderModel(clock: TickingClock(from: start, step: 60))
    model.appeared()
    model.appeared()
    #expect(model.firstShown == start)
  }
}
