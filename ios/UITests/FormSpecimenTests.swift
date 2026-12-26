import XCTest

/// The rules of `docs/product.md`, Forms & failure, on a sample form (DES-12).
/// Where VoiceOver's own focus goes cannot be read here: design 407 has the
/// check on an iPhone.
final class FormSpecimenTests: XCTestCase {
  @MainActor
  private func submit(_ answer: String, on page: SpecimenPage) {
    page.button(answer).tap()
    page.button("Save").tap()
  }

  @MainActor
  private func assertHeard(
    _ sentences: String, on page: SpecimenPage, line: UInt = #line
  ) {
    let heard = page.text("form.heard")
    let isSaid = heard.wait(for: \.label, toEqual: "Heard: \(sentences)", timeout: .change)
    XCTAssertTrue(isSaid, heard.label, line: line)
  }

  @MainActor
  func testOneFixIsMarkedAndTakesTheKeyboard() {
    let page = launchSpecimen("form", .light)
    submit("One fix", on: page)
    assertHeard("Nothing saved. One field needs a fix.", on: page)
    XCTAssertTrue(page.text("Check the email.").exists)
    XCTAssertFalse(page.text("Nothing saved, 1 fields need a fix.").exists)
    XCTAssertTrue(page.takesKeyboard(page.field("Email")))
    keepScreenshot(of: page.app, "one fix")
  }

  /// A failure says what the field holds, since only a change of its text takes
  /// its message away (#2327).
  @MainActor
  private func assertStays(
    _ message: String, under field: String, on page: SpecimenPage, line: UInt = #line
  ) {
    expectToStay(
      page.text(message), message,
      state: { "\(field) holds \(page.field(field).value as? String ?? "nothing")" }, line: line
    )
  }

  /// Focus coming back to a marked field is no edit, though the field writes
  /// its text again.
  @MainActor
  func testAMessageStaysUntilItsFieldChanges() {
    let page = launchSpecimen("form", .light)
    page.button("One fix").tap()
    page.field("Email").tap()
    page.field("Email").typeText("ab")
    page.button("Save").tap()
    assertHeard("Nothing saved. One field needs a fix.", on: page)
    XCTAssertTrue(page.takesKeyboard(page.field("Email")))
    assertStays("Check the email.", under: "Email", on: page)
    page.field("Email").typeText("c")
    XCTAssertTrue(page.text("Check the email.").waitForNonExistence(timeout: .change))
  }

  /// The same where Return sends the form and the keyboard was already there.
  @MainActor
  func testAMessageStaysAfterReturn() {
    let page = launchSpecimen("form", .light)
    page.button("Last fix").tap()
    page.field("Note").tap()
    page.field("Note").typeText("ab\n")
    assertHeard("Nothing saved. One field needs a fix.", on: page)
    assertStays("Check the note.", under: "Note", on: page)
    page.field("Note").typeText("c")
    XCTAssertTrue(page.text("Check the note.").waitForNonExistence(timeout: .change))
  }

  @MainActor
  func testMoreFixesAreListedAndEachGoesToItsField() {
    let page = launchSpecimen("form", .light)
    submit("Three fixes", on: page)
    assertHeard("Nothing saved. 3 fields need a fix.", on: page)
    keepScreenshot(of: page.app, "three fixes")
    page.button("Note — Check the note.").tap()
    XCTAssertTrue(page.takesKeyboard(page.field("Note")))
    page.field("Note").typeText("a")
    XCTAssertTrue(page.text("Check the note.").waitForNonExistence(timeout: .change))
    XCTAssertFalse(page.button("Note — Check the note.").exists)
    XCTAssertTrue(page.text("Check the email.").exists)
  }

  @MainActor
  func testAFailureMarksNoFieldAndKeepsWhatWasTyped() {
    let page = launchSpecimen("form", .light)
    page.field("Email").tap()
    page.field("Email").typeText("ab")
    submit("Dropped", on: page)
    let failed = "Nothing saved. Your connection dropped."
    assertHeard(failed, on: page)
    XCTAssertEqual(page.field("Email").value as? String, "ab")
    keepScreenshot(of: page.app, "failure band")
    page.button("Try again").tap()
    assertHeard("\(failed) | \(failed)", on: page)
    XCTAssertTrue(page.text("Submits 2").exists)
  }

  @MainActor
  func testASuccessIsSaidOnce() {
    let page = launchSpecimen("form", .light)
    submit("Saved", on: page)
    assertHeard("Run logged.", on: page)
  }

  @MainActor
  func testReturnGoesOnAndThenSubmits() {
    let page = launchSpecimen("form", .light)
    page.field("Email").tap()
    page.field("Email").typeText("a\n")
    XCTAssertTrue(page.takesKeyboard(page.secureField("Password")))
    page.secureField("Password").typeText("b\n")
    XCTAssertTrue(page.takesKeyboard(page.field("Note")))
    page.field("Note").typeText("c\n")
    XCTAssertTrue(page.text("Submits 1").waitForExistence(timeout: .change))
  }

  @MainActor
  func testWhileItIsSendingNothingChangesAndNothingIsDisabled() {
    let page = launchSpecimen("form", .light)
    page.field("Email").tap()
    page.field("Email").typeText("ab")
    let resting = page.button("Save").frame
    submit("Held", on: page)
    let button = page.button("Saving")
    XCTAssertTrue(button.waitForExistence(timeout: .change))
    XCTAssertEqual(button.frame.size, resting.size)
    XCTAssertTrue(button.isEnabled)
    button.tap()
    XCTAssertTrue(page.text("Submits 1").exists)
    page.field("Email").tap()
    page.field("Email").typeText("c")
    XCTAssertEqual(page.field("Email").value as? String, "ab")
    XCTAssertTrue(page.field("Email").isEnabled)
    keepScreenshot(of: page.app, "sending")
  }

  @MainActor
  func testAFieldTakesATapAnywhereInItsBox() {
    let page = launchSpecimen("form", .light)
    let field = page.field("Email")
    XCTAssertGreaterThan(field.frame.height, 43.99)
    field.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.05)).tap()
    XCTAssertTrue(page.takesKeyboard(field))
  }

  @MainActor
  func testAPickIsSaidAsSelected() {
    let page = launchSpecimen("form", .light)
    page.button("Navy").tap()
    XCTAssertTrue(page.button("Navy").wait(for: \.isSelected, toEqual: true, timeout: .change))
    XCTAssertFalse(page.button("Black").isSelected)
    page.button("Kilometers").tap()
    XCTAssertTrue(page.button("Kilometers").wait(for: \.isSelected, toEqual: true, timeout: .change))
    XCTAssertFalse(page.button("Miles").isSelected)
  }

  @MainActor
  func testTheSwitchIsOne() {
    let page = launchSpecimen("form", .light)
    let toggle = page.toggle("dialed.run")
    XCTAssertEqual(toggle.value as? String, "0")
    toggle.tap()
    XCTAssertEqual(toggle.value as? String, "1")
  }

  @MainActor
  func testAControlSaysWhatIsStillTrueEachTime() {
    let page = launchSpecimen("form", .light)
    let failed = "Nothing saved. Our end failed."
    page.button("Hide").tap()
    page.app.swipeDown()
    assertHeard(failed, on: page)
    page.button("Hide").tap()
    page.app.swipeDown()
    assertHeard("\(failed) | \(failed)", on: page)
  }

  @MainActor
  func testBothThemesAreDrawnUpToTheLargestText() throws {
    for theme in [XCUIDevice.Appearance.light, .dark] {
      try launchSpecimen("form", theme).app.audit(for: [.contrast, .hitRegion])
      _ = launchSpecimen("form", theme, size: "UICTContentSizeCategoryAccessibilityXXXL")
    }
  }
}
