import DialedDomain
import XCTest

/// Adding a piece by its link, in each of its states (iOS-2 item 4; design
/// 431).
final class AddByLinkScreenTests: XCTestCase {
  private let missed = "We couldn't read that page. Fill in what you know."

  @MainActor
  func testAReadPageFillsTheFormAndItIsAdded() {
    let page = paste(in: "closetFull")
    XCTAssertEqual(page.field("Model / name, From link").value as? String, "Rover Half-zip")
    expect(page.heading("Already in your closet, Tops"), "the pieces like it")
    keepScreenshot(of: page.app, "add by link, filled")
    checkScreen(page.app, .addByLink, state: "add-by-link-filled")
    page.button("Add to closet").tapAtRest()
    XCTAssertTrue(page.screen("addByLink").waitForNonExistence(timeout: .change), "it closes")
  }

  @MainActor
  func testWhileThePageIsReadTheEmptyFieldsWait() {
    let page = paste(in: "linkReading")
    expect(page.text(containing: "Reading"), "the wait")
    XCTAssertEqual(page.field("Brand, From link").value as? String, "Janji")
    keepScreenshot(of: page.app, "add by link, reading")
    checkScreen(page.app, .addByLink, state: "add-by-link-reading")
  }

  /// At ordinary sizes the system's own prompt stays on one line, so the box is
  /// as high with something typed as without.
  @MainActor
  func testTypingInAFieldThatWaitsKeepsItsHeight() {
    let page = paste(in: "linkReading", size: "UICTContentSizeCategoryL")
    let field = page.field("Model / name")
    XCTAssertEqual(field.placeholderValue, "Waiting for the page")
    let waiting = field.frame.height
    field.tapAtRest()
    field.typeText("Rover")
    XCTAssertEqual(field.value as? String, "Rover")
    XCTAssertEqual(field.frame.height, waiting, accuracy: 1, "as high as while it waited")
  }

  /// Apple's check draws the page at every text size, and looks only at what is
  /// in view as it starts and still is at the largest. So the field goes near
  /// the top first.
  @MainActor
  func testAFieldThatWaitsFitsItsWordsAtEverySize() throws {
    let page = paste(in: "linkReading")
    let field = page.field("Model / name")
    try page.bring(field, to: 140)
    try page.app.audit(for: [.dynamicType, .textClipped])
  }

  /// At this size the prompt wraps, as a menu's words do, and is said once: by
  /// the field, not as a text beside it.
  @MainActor
  func testAtTheLargestTextAFieldThatWaitsShowsAllItsWords() throws {
    let page = paste(in: "linkReading", size: "UICTContentSizeCategoryAccessibilityXXXL")
    let field = page.field("Model / name")
    try page.bring(field, to: 240)
    XCTAssertEqual(field.value as? String, "Waiting for the page")
    let sameWords = page.texts("Waiting for the page")
    XCTAssertFalse(sameWords.contains { $0.frame.intersects(field.frame) }, "a second text that says it")
    XCTAssertEqual(
      field.frame.height, page.button("Layer").frame.height, accuracy: 1, "as high as the menu under it"
    )
    keepScreenshot(of: page.app, "add by link, reading, at the largest text")
    touch("a press on its label") {
      field.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 40, dy: -20)).tap()
    }
    XCTAssertTrue(page.takesKeyboard(field), "a press on its label: typing goes to it")
    field.typeText("Rover")
    XCTAssertEqual(field.value as? String, "Rover")
  }

  @MainActor
  func testAPageThatCannotBeReadKeepsTheLink() {
    let page = paste(in: "linkMissed")
    expect(page.text(containing: missed), "why it is empty")
    XCTAssertEqual(
      page.field("Product link, optional").value as? String, "https://janji.com/rover"
    )
    keepScreenshot(of: page.app, "add by link, missed")
    checkScreen(page.app, .addByLink, state: "add-by-link-missed")
    page.button("Add to closet").tapAtRest()
    expect(page.text(containing: "Give it a name."), "the field to fix")
  }

  /// What it says is of the page it could not read, and no other.
  @MainActor
  func testAnotherLinkTakesTheMissedNoticeAway() {
    let page = paste(in: "linkMissed")
    let reason = page.text(containing: missed)
    expect(reason, "why it is empty")
    page.field("Product link, optional").tapAtRest()
    page.app.typeText("x")
    XCTAssertTrue(reason.waitForNonExistence(timeout: .change), "the notice, gone")
  }

  /// There is nothing to choose where a category has one type (D-75).
  @MainActor
  func testACategoryWithOneTypeAsksForNone() {
    let page = paste(in: "linkMissed")
    let type = page.heading("Type")
    expect(type, "the type of a top")
    page.button("Category").tapAtRest()
    page.button("Gloves").tapAtRest()
    XCTAssertTrue(type.waitForNonExistence(timeout: .change), "the type of gloves")
    keepScreenshot(of: page.app, "add by link, gloves")
  }

  /// The field cuts a long address to one line (owner, 2026-12-28), and gives
  /// VoiceOver all of it.
  @MainActor
  func testALongLinkIsCutForTheEyeAlone() {
    let short = paste(in: "linkMissed").field("Product link, optional").frame.height
    let link = "shop.example/collections/running/products/a-rather-long-half-zip-name-in-navy"
    let page = paste(link, in: "linkMissed")
    let field = page.field("Product link, optional")
    XCTAssertEqual(field.value as? String, "https://\(link)")
    XCTAssertEqual(field.frame.height, short, accuracy: 1, "as high as with a short link")
    keepScreenshot(of: page.app, "add by link, a long link")
  }

  /// At this size the first step is scrolled to reach Continue.
  @MainActor
  func testAtTheLargestTextTheFormOpensAtItsTop() {
    let page = paste(in: "linkMissed", size: "UICTContentSizeCategoryAccessibilityXXXL")
    XCTAssertTrue(page.button("Close").isHittable, "Close, in view")
    let reason = page.text(containing: missed)
    XCTAssertGreaterThan(reason.frame.minY, page.button("Close").frame.minY, "why it is empty, under it")
    keepScreenshot(of: page.app, "add by link, missed, at the largest text")
  }

  /// Every field and menu here whose label says more than its name. Its place
  /// for VoiceOver takes the label in, which at this size is higher than the
  /// box. A press still has to land in the box.
  @MainActor
  func testAtTheLargestTextAPressLandsInTheBox() {
    let page = paste(in: "closetFull", size: "UICTContentSizeCategoryAccessibilityXXXL")
    for (label, picked) in [
      ("Category, From link", "Top"), ("Layer, From link", "Mid"),
      ("Weight, From link", "Light"), ("Fabric, From link", "Merino")
    ] {
      page.bringToTheMiddle(page.button(label))
      page.scrollALittle()
      page.button(label).tapAtRest()
      expect(page.button(picked), "\(label): its menu, open")
      page.button(picked).tapAtRest()
    }
    for label in ["Model / name, From link", "Brand, From link", "Product link, optional"] {
      page.bringToTheMiddle(page.field(label))
      page.scrollALittle()
      page.field(label).tapAtRest()
      XCTAssertTrue(page.takesKeyboard(page.field(label)), "\(label): typing goes to it")
      XCTAssertTrue(page.putTheKeyboardAway(), "\(label): the keyboard, put away")
    }
  }

  @MainActor
  func testOutOfReadsItSaysWhenTheyAreBack() {
    let page = paste(in: "linkNoReads")
    expect(page.text(containing: "No reads left"), "the reason")
    keepScreenshot(of: page.app, "add by link, no reads left")
    checkScreen(page.app, .addByLink, state: "add-by-link-no-reads-left")
  }

  @MainActor
  func testARefusedLinkStaysOnTheFirstStep() {
    let page = paste(in: "linkRefused", opensTheForm: false)
    expect(page.text(containing: "That link isn't allowed here."), "the reason")
    XCTAssertFalse(page.button("Add to closet").exists)
    keepScreenshot(of: page.app, "add by link, refused")
    // The refusal puts the cursor back in the field. The checks look at a page
    // with no keyboard.
    XCTAssertTrue(page.putTheKeyboardAway(), "the keyboard, put away")
    checkScreen(page.app, .addByLink, state: "add-by-link-refused")
  }

  @MainActor
  func testWithNoConnectionTheLinkIsKept() {
    let page = paste(in: "linkOffline", opensTheForm: false)
    expect(page.text(containing: "Your connection dropped."), "the reason")
    XCTAssertEqual(page.field("Paste a product link").value as? String, "janji.com/rover")
    keepScreenshot(of: page.app, "add by link, offline")
    checkScreen(page.app, .addByLink, state: "add-by-link-offline")
  }

  @MainActor
  func testCloseAsksOnceSomethingIsTyped() {
    let page = open(in: "closetFull")
    page.button("Close").tapAtRest()
    XCTAssertTrue(page.screen("addByLink").waitForNonExistence(timeout: .change), "nothing to lose")
    page.button("Add a piece").tapAtRest()
    page.field("Paste a product link").tapAtRest()
    page.app.typeText("janji.com")
    page.button("Close").tapAtRest()
    page.button("Keep editing").tapAtRest()
    XCTAssertEqual(page.field("Paste a product link").value as? String, "janji.com")
    page.button("Close").tapAtRest()
    page.button("Discard").tapAtRest()
    XCTAssertTrue(page.screen("addByLink").waitForNonExistence(timeout: .change), "it closes")
  }

  @MainActor
  func testASessionThatEndsAsksForLogInOverTheFormAndAddsThePiece() {
    let page = paste(in: "linkSessionEnds")
    page.button("Add to closet").tapAtRest()
    expect(page.screen("logInAgain"), "log in, over the form")
    expect(page.text(containing: "Your changes are still here."), "nothing is lost")
    XCTAssertEqual(page.field("Email").value as? String, "dana@example.com")
    keepScreenshot(of: page.app, "add by link, signed out")
    page.secureField("Password").tapAtRest()
    page.app.typeText("password")
    page.button("Log in").tapAtRest()
    page.refuseTheOfferToSave()
    XCTAssertTrue(page.screen("addByLink").waitForNonExistence(timeout: .change), "it is added")
    expect(page.screen("closet"), "the closet")
  }

  @MainActor
  func testSigningOutInsteadLeavesTheForm() {
    let page = paste(in: "linkSessionEnds")
    page.button("Add to closet").tapAtRest()
    expect(page.screen("logInAgain"), "log in, over the form")
    XCTAssertTrue(page.reach(page.button("Sign out")), "the way out")
    page.button("Sign out").tapAtRest()
    expect(page.text(containing: "Your changes will be lost."), "what it costs")
    keepScreenshot(of: page.app, "add by link, sign out?")
    page.answer("Sign out").tapAtRest()
    expect(page.screen("logIn"), "log in")
    XCTAssertTrue(page.screen("addByLink").waitForNonExistence(timeout: .session), "the form, gone")
  }

  @MainActor
  func testNewTermsCoverTheFormAndGiveItBack() {
    // Nothing answers there.
    let page = paste(in: "linkNewTerms", website: "http://localhost:9")
    page.button("Add to closet").tapAtRest()
    expect(page.heading("Our terms changed"), "the terms, over the form")
    keepScreenshot(of: page.app, "add by link, new terms")
    page.button("Read the terms, opens the web").tapAtRest()
    page.closeTheWebsite(until: page.heading("Our terms changed"))
    expect(page.button("Add to closet"), "the form is back")
    XCTAssertEqual(page.field("Model / name, From link").value as? String, "Rover Half-zip")
    page.button("Add to closet").tapAtRest()
    XCTAssertTrue(page.screen("addByLink").waitForNonExistence(timeout: .change), "it is added")
  }

  @MainActor
  func testAtTheLargestTextInDark() {
    let page = paste(
      in: "closetFull", .dark, size: "UICTContentSizeCategoryAccessibilityXXXL"
    )
    keepScreenshot(of: page.app, "add by link, largest text")
  }

  @MainActor
  private func open(
    in scenario: String, _ theme: XCUIDevice.Appearance? = nil,
    size: String? = nil, website: String? = nil
  ) -> AppPage {
    let page = launchStubbed(scenario, on: "closet", theme, size: size, website: website)
    page.button("Add a piece").tapAtRest()
    expect(page.screen("addByLink"), "add by link")
    return page
  }

  @MainActor
  private func paste(
    _ link: String = "janji.com/rover", in scenario: String, _ theme: XCUIDevice.Appearance? = nil,
    size: String? = nil, opensTheForm: Bool = true, website: String? = nil
  ) -> AppPage {
    let page = open(in: scenario, theme, size: size, website: website)
    page.field("Paste a product link").tapAtRest()
    page.app.typeText(link)
    page.button("Continue").tapAtRest()
    if opensTheForm {
      expect(page.button("Add to closet"), "the form")
    }
    return page
  }
}

@MainActor
private extension AppPage {
  /// Drags the page until `element` starts near `height`. Slowly: at any more
  /// than that the page glides on, past where it was dragged to.
  func bring(_ element: XCUIElement, to height: Double, line: UInt = #line) throws {
    let away = {
      _ = try app.settled()
      return element.frame.minY - height
    }
    for _ in 0 ..< 8 {
      let way = try min(max(away(), -400), 400)
      if abs(way) <= 40 {
        return
      }
      let start = app.coordinate(withNormalizedOffset: .zero)
        .withOffset(CGVector(dx: 8, dy: app.frame.midY + way / 2))
      start.press(
        forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -way)),
        withVelocity: .slow, thenHoldForDuration: 0.3
      )
    }
    XCTAssertLessThanOrEqual(try abs(away()), 40, "how far it is from where it was dragged to", line: line)
  }
}
