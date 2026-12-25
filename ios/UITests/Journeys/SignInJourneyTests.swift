import XCTest

/// Signing in for real: the form, the account's gate and the closet, against
/// the lane's own Worker (#1966, design 415).
///
/// It is one journey, because it signs in through the simulator's real
/// Keychain: the session outlives the app, and a second test would start with
/// it. It needs a simulator that nobody is signed in on.
final class SignInJourneyTests: XCTestCase {
  @MainActor
  func testARunnerSignsInGoesRoundTheTabsAndSignsOut() async throws {
    let seed = try SeedClient()
    let account = try await seed.account(journey: "sign-in")
    _ = try await seed.seed("onboarded", for: account)
    _ = try await seed.seed("closet-piece", for: account, ["name": .text("Journey shell")])

    let page = try openLogIn()
    page.field("Email").tap()
    page.field("Email").typeText("\(account.email)\n")
    let password = page.secureField("Password")
    password.typeText("\(account.password)x\n")
    let refusal = page.text(containing: "That password doesn't match this email.")
    XCTAssertTrue(refusal.waitForExistence(timeout: 20), "the refusal")

    password.tap()
    password.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 40))
    password.typeText("\(account.password)\n")
    XCTAssertTrue(page.screen("closet").waitForExistence(timeout: 30), "the closet")
    page.declineToSaveThePassword()
    XCTAssertTrue(page.piece("Journey shell").waitForExistence(timeout: 20), "the runner's piece")
    keepScreenshot(of: page.app, "the closet, from the server")

    page.app.terminate()
    page.app.launch()
    XCTAssertTrue(page.screen("closet").waitForExistence(timeout: 20), "still signed in")
    XCTAssertTrue(page.piece("Journey shell").waitForExistence(timeout: 20), "the piece again")

    for (tab, screen) in [("Feed", "feed"), ("Call", "call"), ("You", "you")] {
      page.tab(tab).tap()
      XCTAssertTrue(page.screen(screen).waitForExistence(timeout: 5), screen)
      keepScreenshot(of: page.app, "tab, \(screen)")
    }
    page.button("Sign out, On this iPhone").tap()
    XCTAssertTrue(page.screen("logIn").waitForExistence(timeout: 30), "signed out")
    page.app.terminate()
    page.app.launch()
    XCTAssertTrue(page.screen("logIn").waitForExistence(timeout: 20), "still signed out")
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
}
