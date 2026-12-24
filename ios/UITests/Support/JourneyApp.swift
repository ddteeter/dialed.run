import Foundation
import XCTest

@MainActor
extension XCUIApplication {
  /// Launches the app signed in as `account`, on the lane's own Worker.
  func launch(as account: SeedClient.Account) throws {
    let environment = ProcessInfo.processInfo.environment
    launchEnvironment["API_BASE_URL"] = try XCTUnwrap(
      environment["API_BASE_URL"],
      "API_BASE_URL is not set; run the journey with ios/scripts/journeys"
    )
    launchEnvironment["DIALED_TEST_SESSION"] = account.token
    launch()
  }
}
