import Foundation
import XCTest

@MainActor
extension XCUIApplication {
  /// Launches the app signed in as `account`, on the lane's own Worker.
  func launch(as account: SeedClient.Account) throws {
    launchEnvironment["DIALED_TEST_SESSION"] = account.token
    try launchOnTheLanesWorker()
  }

  /// Launches the app as a runner has it, on the lane's own Worker: its
  /// session is in the Keychain, so it outlives the app.
  func launchOnTheLanesWorker() throws {
    launchEnvironment["API_BASE_URL"] = try XCTUnwrap(
      ProcessInfo.processInfo.environment["API_BASE_URL"],
      "API_BASE_URL is not set; run the journey with ios/scripts/journeys"
    )
    launch()
  }
}
