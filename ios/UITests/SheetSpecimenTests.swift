import XCTest

/// How each sheet opens, closes and asks (DES-13).
final class SheetSpecimenTests: XCTestCase {
  @MainActor
  func testASheetClosesByItsButtonAndByASwipe() {
    let page = launchSheets()
    page.open("Fitted")
    page.button("Close").tap()
    XCTAssertTrue(page.button("Close").waitForNonExistence(timeout: .change))
    page.open("Fitted")
    page.swipeSheetAway("Fitted")
    XCTAssertTrue(page.button("Close").waitForNonExistence(timeout: .change))
  }

  @MainActor
  func testAWaitingSheetStays() {
    let page = launchSheets()
    page.open("Waiting")
    page.button("Close").tap()
    page.swipeSheetAway("Waiting")
    XCTAssertTrue(page.button("Close").isHittable)
  }

  @MainActor
  func testCloseAsksBeforeWhatWasTypedIsLost() {
    let page = launchSheets()
    page.open("Typed")
    page.button("Close").tap()
    XCTAssertTrue(page.text("Discard what you typed?").waitForExistence(timeout: .change))
    keepScreenshot(of: page.app, "sheets asking after Close")
    page.button("Keep editing").tap()
    XCTAssertTrue(page.button("Keep editing").waitForNonExistence(timeout: .change))
    page.button("Close").tap()
    page.button("Discard").tap()
    XCTAssertTrue(page.button("Close").waitForNonExistence(timeout: .change))
  }

  @MainActor
  func testAFlickAsksBeforeWhatWasTypedIsLost() {
    let page = launchSheets()
    page.open("Typed")
    page.swipeSheetAway("Typed", XCUIGestureVelocity(2000))
    XCTAssertTrue(page.text("Discard what you typed?").waitForExistence(timeout: .change))
    keepScreenshot(of: page.app, "sheets asking after a flick")
    page.button("Keep editing").tap()
    XCTAssertTrue(page.button("Keep editing").waitForNonExistence(timeout: .change))
    XCTAssertTrue(page.button("Close").isHittable)
  }

  @MainActor
  func testASlowDragAsksBeforeWhatWasTypedIsLost() {
    let page = launchSheets()
    page.open("Typed")
    page.swipeSheetAway("Typed")
    XCTAssertTrue(page.text("Discard what you typed?").waitForExistence(timeout: .change))
  }

  /// A swipe that is asked about must not stop SwiftUI hearing of later ones.
  @MainActor
  func testASheetStillOpensAndClosesAfterOneThatAsked() {
    let page = launchSheets()
    page.open("Typed")
    page.swipeSheetAway("Typed", XCUIGestureVelocity(2000))
    XCTAssertTrue(page.button("Discard").waitForExistence(timeout: .change))
    page.button("Discard").tap()
    XCTAssertTrue(page.button("Close").waitForNonExistence(timeout: .change))
    page.open("Fitted")
    page.swipeSheetAway("Fitted")
    XCTAssertTrue(page.button("Close").waitForNonExistence(timeout: .change))
    page.open("Resizable")
    XCTAssertTrue(page.button("Close").isHittable)
  }

  @MainActor
  func testASheetWithItsOwnWayOutHasNoClose() {
    let page = launchSheets()
    page.open("Own buttons")
    XCTAssertFalse(page.button("Close").exists)
    page.swipeSheetAway("Own buttons")
    XCTAssertTrue(page.text("What the sheet holds.").isHittable)
  }

  @MainActor
  func testAConfirmKeepsItsFailureAndItsRetry() {
    let page = launchSheets()
    page.button("Confirm").tap()
    XCTAssertTrue(page.button("Keep it").waitForExistence(timeout: .change))
    page.button("Discard").tap()
    XCTAssertTrue(page.text("You are offline.").waitForExistence(timeout: .change))
    keepScreenshot(of: page.app, "sheets confirm failed")
    page.button("Try again").tap()
    XCTAssertTrue(page.button("Keep it").waitForNonExistence(timeout: .change))
  }

  @MainActor
  func testAPermanentConfirmCanBeLeft() {
    let page = launchSheets()
    page.button("Permanent").tap()
    XCTAssertTrue(page.button("Keep it").waitForExistence(timeout: .change))
    keepScreenshot(of: page.app, "sheets permanent")
    page.button("Keep it").tap()
    XCTAssertTrue(page.button("Keep it").waitForNonExistence(timeout: .change))
  }

  @MainActor
  func testAReceiptTakesTheSheetsPlace() {
    let page = launchSheets()
    page.open("Receipt")
    page.button("Send").tap()
    XCTAssertTrue(page.text("Thanks for telling us.").waitForExistence(timeout: .change))
    page.button("Done").tap()
    XCTAssertTrue(page.button("Done").waitForNonExistence(timeout: .change))
  }

  @MainActor
  func testAPrimerHasOneWayOn() {
    let page = launchSheets()
    page.button("Primer").tap()
    XCTAssertTrue(page.button("Continue").waitForExistence(timeout: .change))
    XCTAssertFalse(page.button("Close").exists)
    page.button("Continue").tap()
    XCTAssertTrue(page.button("Continue").waitForNonExistence(timeout: .change))
  }

  @MainActor
  private func launchSheets() -> SpecimenPage {
    let app = XCUIApplication()
    app.launchEnvironment["DIALED_SPECIMEN"] = "sheets"
    app.launch()
    let page = SpecimenPage(app: app)
    XCTAssertTrue(page.button("Fitted").waitForExistence(timeout: .change))
    keepScreenshot(of: app, "sheets")
    return page
  }
}
