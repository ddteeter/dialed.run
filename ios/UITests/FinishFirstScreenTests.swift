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
  func testASignOutThatFailsSaysSoAndCanBeTriedAgain() {
    let page = launchStubbed("signOutFails", on: "finishFirst")
    page.button("Sign out").tap()
    expect(page.text(containing: "Still signed in"), "still signed in", within: .session)
    expect(page.button("Try again"), "Try again")
    keepScreenshot(of: page.app, "sign-out fails")
  }

  @MainActor
  func testABuildTooOldOffersOnlyTheUpdate() {
    for (theme, size) in [
      (XCUIDevice.Appearance.light, "UICTContentSizeCategoryL"),
      (.dark, "UICTContentSizeCategoryAccessibilityXXXL")
    ] {
      let page = launchStubbed("tooOld", on: "update", theme, size: size)
      expect(page.heading("Update dialed.run"), "the title")
      XCTAssertFalse(page.button("Sign out").exists)
      let name = "update, \(theme == .dark ? "dark, largest text" : "light")"
      keepScreenshot(of: page.app, name)
      XCTAssertTrue(page.reach(page.button("Open TestFlight")), "the button")
      keepScreenshot(of: page.app, "\(name), scrolled to the button")
    }
  }

  @MainActor
  func testSigningOutGoesBackToLogIn() {
    let page = launchStubbed("noUsername", on: "finishFirst")
    page.button("Sign out").tap()
    expect(page.screen("logIn"), "log in", within: .session)
  }
}
