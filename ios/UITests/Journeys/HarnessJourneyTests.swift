import XCTest

/// The journeys' own proof (TEST-08): the test runner reaches the lane's
/// seed server, and the app launches with the session it made.
final class HarnessJourneyTests: XCTestCase {
  @MainActor
  func testTheRunnerMakesAnAccountAndLaunchesTheAppWithIt() async throws {
    let seed = try SeedClient()
    let account = try await seed.account(journey: "harness")
    XCTAssertNotNil(account.handle)
    let ids = try await seed.seed("closet-piece", for: account, ["name": .text("Harness shell")])
    XCTAssertNotNil(ids["pieceId"])

    let app = XCUIApplication()
    try app.launch(as: account)
    XCTAssertEqual(app.state, .runningForeground)
  }
}
