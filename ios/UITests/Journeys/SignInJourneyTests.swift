import XCTest

/// Signing in for real: the form, the account's gate and the closet, against
/// the lane's own Worker (#1966, design 415).
///
/// The session goes in the simulator's real Keychain, which outlives the app,
/// so these start on a simulator that nobody is signed in on.
final class SignInJourneyTests: XCTestCase {
  @MainActor
  func testAWrongPasswordIsRefusedByTheServer() async throws {
    let account = try await SeedClient().account(journey: "wrong-password")
    let page = try openLogIn()
    signIn(page, account.email, "not \(account.password)")
    let reason = page.text(containing: "That password doesn't match this email.")
    XCTAssertTrue(reason.waitForExistence(timeout: 20), "the reason")
    XCTAssertTrue(page.screen("logIn").exists)
  }

  @MainActor
  func testARunnerSignsInToTheirClosetAndStaysSignedIn() async throws {
    let seed = try SeedClient()
    let account = try await seed.account(journey: "sign-in")
    _ = try await seed.seed("onboarded", for: account)
    _ = try await seed.seed("closet-piece", for: account, ["name": .text("Journey shell")])

    let page = try openLogIn()
    signIn(page, account.email, account.password)
    XCTAssertTrue(page.screen("closet").waitForExistence(timeout: 30), "the closet")
    XCTAssertTrue(page.piece("Journey shell").waitForExistence(timeout: 20), "the runner's piece")
    keepScreenshot(of: page.app, "the closet, from the server")

    page.app.terminate()
    page.app.launch()
    XCTAssertTrue(page.screen("closet").waitForExistence(timeout: 20), "still signed in")
  }

  @MainActor
  private func openLogIn() throws -> AppPage {
    let app = XCUIApplication()
    try app.launchOnTheLanesWorker()
    let page = AppPage(app: app)
    XCTAssertTrue(
      page.screen("logIn").waitForExistence(timeout: 20),
      "not on Log in: erase the simulator if an earlier run left it signed in"
    )
    return page
  }

  @MainActor
  private func signIn(_ page: AppPage, _ email: String, _ password: String) {
    page.field("Email").tap()
    page.field("Email").typeText("\(email)\n")
    page.secureField("Password").typeText("\(password)\n")
  }
}
