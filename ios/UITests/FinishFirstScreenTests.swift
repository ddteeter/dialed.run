import XCTest

/// What is finished on the website before the app goes on (iOS-2 item 13;
/// design 415).
final class FinishFirstScreenTests: XCTestCase {
  @MainActor
  func testEachThingToFinishHasItsOwnWords() {
    let screens = [
      ("noUsername", "Pick a username"), ("newTerms", "Our terms changed"),
      ("notSetUp", "Finish setting up"), ("leaving", "Keep your account?")
    ]
    for (scenario, title) in screens {
      let page = launchStubbed(scenario, on: "finishFirst")
      expect(page.heading(title), title)
      keepScreenshot(of: page.app, scenario)
    }
  }

  @MainActor
  func testSigningOutGoesBackToLogIn() {
    let page = launchStubbed("noUsername", on: "finishFirst")
    page.button("Sign out").tap()
    expect(page.screen("logIn"), "log in")
  }
}
