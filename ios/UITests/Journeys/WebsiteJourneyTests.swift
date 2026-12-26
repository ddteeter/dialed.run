import XCTest

/// The pages of the website the app opens, in the system's browser sheet
/// (iOS-2 item 13; design 415). The sheet has a session of its own.
final class WebsiteJourneyTests: XCTestCase {
  @MainActor
  func testTheWebsiteAsksEachRunnerToLogInThenGoesToItsPage() async throws {
    // The first page a new Worker serves is slow.
    executionTimeAllowance = 240
    let seed = try SeedClient()
    let first = try await seed.account(journey: "website-one")
    let second = try await seed.account(journey: "website-two")

    let app = XCUIApplication()
    try app.launch(as: first)
    let page = AppPage(app: app)
    XCTAssertTrue(page.heading("Finish setting up").waitForExistence(timeout: 30), "set-up")
    page.button("Finish setting up, opens the web").tap()
    page.logInOnTheWebsite(as: first)
    keepScreenshot(of: app, "the website, after its Log in")
    page.closeTheWebsite()

    page.button("Sign out").tap()
    XCTAssertTrue(page.screen("logIn").waitForExistence(timeout: 20), "the app's Log in")
    page.field("Email").tap()
    page.field("Email").typeText("\(second.email)\n")
    page.secureField("Password").typeText("\(second.password)\n")
    page.refuseTheOfferToSave()
    XCTAssertTrue(page.screen("finishFirst").waitForExistence(timeout: 30), "set-up, for the second")
    page.button("Finish setting up, opens the web").tap()
    page.logInOnTheWebsite(as: second)
  }
}
