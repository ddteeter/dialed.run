import DialedDomain
import XCTest

final class PlaceholderScreenTests: XCTestCase {
  @MainActor
  func testLaunch() {
    let screen = PlaceholderScreen(RunOptions.current.launch())
    checkScreen(screen.app, .placeholder, state: "launch")
  }
}
