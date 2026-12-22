@testable import DialedDesignCore
import Testing

struct PullToCloseTests {
  @Test(arguments: [
    (0.0, 120.0, true), (0, 119, false), (0, -300, false),
    (119, 120, true), (120, 120, false), (-119, 120, true), (-120, 120, false)
  ])
  func `a pull closes when it is long and mostly down`(across: Double, down: Double, closes: Bool) {
    #expect(PullToClose.closes(across: across, down: down) == closes)
  }
}
