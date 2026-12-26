import XCTest

/// Log in (iOS-2 item 1; design 415).
final class SignInScreenTests: XCTestCase {
  @MainActor
  func testSigningInOpensTheCloset() {
    let page = launchStubbed("signedOut", on: "logIn")
    keepScreenshot(of: page.app, "log in")
    signIn(page)
    expect(page.screen("closet"), "the closet", within: .session)
    XCTAssertFalse(page.screen("logIn").exists)
  }

  @MainActor
  func testAWrongPasswordSaysSoAndKeepsWhatWasTyped() {
    let page = launchStubbed("wrongPassword", on: "logIn")
    signIn(page)
    let reason = page.text(containing: "That password doesn't match this email.")
    expect(reason, "the reason", within: .session)
    // Focus goes back to the password a moment later, and the reason stays.
    expectToStay(reason, "the reason")
    XCTAssertEqual(page.field("Email").value as? String, "runner@example.com")
    keepScreenshot(of: page.app, "wrong password")
  }

  @MainActor
  func testEmptyFieldsAreAskedFor() {
    let page = launchStubbed("signedOut", on: "logIn")
    page.button("Log in").tap()
    expect(
      page.text(containing: "Enter your email address."), "the email's message", within: .session
    )
    expect(page.text(containing: "Enter your password."), "the password's message")
  }

  @MainActor
  func testNoConnectionSaysNothingWasSignedIn() {
    let page = launchStubbed("signInOffline", on: "logIn", .dark)
    signIn(page)
    expect(page.text(containing: "Your connection dropped."), "the reason", within: .session)
    keepScreenshot(of: page.app, "sign-in with no connection")
  }

  @MainActor
  func testAClosedAccountSaysWhy() {
    let page = launchStubbed("accountClosed", on: "logIn")
    signIn(page)
    expect(page.heading("Account closed"), "the notice", within: .session)
    keepScreenshot(of: page.app, "closed account")
  }

  @MainActor
  func testTheLargestTextStillReachesTheButton() {
    let page = launchStubbed(
      "signedOut", on: "logIn", size: "UICTContentSizeCategoryAccessibilityXXXL"
    )
    page.app.swipeUp()
    expect(page.button("Log in"), "the button")
    keepScreenshot(of: page.app, "log in, largest text")
  }

  @MainActor
  private func signIn(_ page: AppPage) {
    page.field("Email").tap()
    page.field("Email").typeText("runner@example.com\n")
    page.secureField("Password").typeText("a long enough password\n")
  }
}
