import XCTest

/// The Call in each of its states (design 430).
final class CallScreenTests: XCTestCase {
  @MainActor
  private func openCall(
    _ scenario: String, _ theme: XCUIDevice.Appearance? = nil, size: String? = nil
  ) -> AppPage {
    let page = launchStubbed(scenario, on: "closet", theme, size: size)
    page.tab("Call").choose()
    expect(page.screen("call"), "the Call")
    return page
  }

  @MainActor
  func testTheVerbIsTheHeadingOverTheKit() {
    let page = openCall("callConfident")
    expect(page.heading("Wear this"), "the verb")
    expect(page.button("Tomorrow, 6:15 AM"), "the hour")
    expect(page.text(containing: "Confident, 9 runs in band"), "how sure it is")
    expect(page.text(containing: "a workout feels about 9 degrees warmer"), "the effort line")
    expect(page.text(containing: "Janji Rover Half-zip"), "a piece")
    keepScreenshot(of: page.app, "call")
    page.bringToTheMiddle(page.text(containing: "Your verdicts by temperature"))
    keepScreenshot(of: page.app, "call, the rest")
  }

  @MainActor
  func testAtTheLargestTextInTheDarkItAllFits() {
    let page = openCall(
      "callConfident", .dark, size: "UICTContentSizeCategoryAccessibilityXXXL"
    )
    expect(page.heading("Wear this"), "the verb")
    XCTAssertLessThanOrEqual(page.button("Race").frame.maxX, page.app.frame.maxX)
    keepScreenshot(of: page.app, "call, largest text")
    let piece = page.text(containing: "Rover Half-zip")
    XCTAssertTrue(piece.label.hasSuffix("Dialed 8 of 9, 32 to 41 degrees"), "one stop: \(piece.label)")
    page.bringToTheMiddle(piece)
    keepScreenshot(of: page.app, "call, a kit line, largest text")
  }

  @MainActor
  func testABorrowedCallSaysSoInItsHeading() {
    let page = openCall("callBorrowed")
    expect(page.heading("Borrowed call, Probably wear"), "the heading")
    expect(page.text(containing: "This comes from other runners"), "whose runs")
    keepScreenshot(of: page.app, "borrowed call")
  }

  @MainActor
  func testWithNoForecastItSaysSo() {
    let page = openCall("callNoForecast")
    expect(page.heading("No forecast, Probably wear"), "the heading")
    expect(page.text(containing: "There's no forecast for this hour"), "why")
    keepScreenshot(of: page.app, "no forecast")
  }

  @MainActor
  func testBeforeThereIsACallThereIsTheCount() {
    let page = openCall("callLearning")
    expect(page.heading("11 more verdicts"), "the count")
    expect(page.text(containing: "4 of 15 verdicts counted"), "the progress")
    expect(page.button("Log a run"), "Log a run")
    keepScreenshot(of: page.app, "before the first call")
  }

  @MainActor
  func testARunLoggedOnTheWebsiteIsCountedOnceItsPageIsPutAway() {
    let page = openCall("callFirst")
    expect(page.heading("1 more verdict"), "the count")
    page.button("Log a run").tapAtRest()
    page.closeTheWebsite()
    expect(page.heading("Wear this"), "the first Call")
  }

  @MainActor
  func testAVerdictGivenFromTheFeedIsCountedOnceItsPageIsPutAway() {
    let page = openCall("callFirst")
    expect(page.heading("1 more verdict"), "the count")
    page.tab("Feed").choose()
    expect(page.piece("@dana_k"), "the first post")
    let more = page.button("Show more")
    XCTAssertTrue(page.reach(more), "Show more, in reach")
    more.tapAtRest()
    let own = page.piece("@stub")
    expect(own, "the runner's own run")
    XCTAssertTrue(page.reach(own), "their run, in reach")
    own.tapAtRest()
    let verdict = page.button("Did it work?, opens the web")
    expect(verdict, "the verdict")
    XCTAssertTrue(page.reach(verdict), "the verdict, in reach")
    verdict.tapAtRest()
    page.closeTheWebsite()
    page.tab("Call").choose()
    expect(page.heading("Wear this"), "the first Call")
  }

  @MainActor
  func testVerdictsThatDoNotCountAreExplained() {
    let page = openCall("callNoneCounted", .dark)
    expect(page.text(containing: "Yours so far have none."), "why none count")
    keepScreenshot(of: page.app, "none counted")
  }

  @MainActor
  func testWithNoConnectionThereIsOnlyTheReason() {
    let page = openCall("callOffline")
    expect(page.text(containing: "Your connection dropped."), "the reason")
    expect(page.button("Try again"), "Try again")
    keepScreenshot(of: page.app, "call, offline")
  }

  @MainActor
  func testAPickThatFailsGoesBack() {
    let page = openCall("callThenOffline")
    expect(page.heading("Wear this"), "the verb")
    page.button("Race").tapAtRest()
    expect(page.text(containing: "Your connection dropped."), "the reason")
    XCTAssertTrue(page.button("Easy").isSelected)
    XCTAssertTrue(page.heading("Wear this").exists, "the Call it had")
    keepScreenshot(of: page.app, "call, a pick that failed")
  }

  /// The margin is narrower than a bracket there, and cut it (#2594).
  @MainActor
  func testAtTheLargestTextTheLoadingBracketsStayOnTheScreen() {
    let page = openCall("callThenLoading", size: "UICTContentSizeCategoryAccessibilityXXXL")
    expect(page.heading("Wear this"), "the verb")
    page.button("Race").tapAtRest()
    for side in ["[", "]"] {
      expect(page.text(containing: side), "a \(side)")
      for bracket in page.texts(side) {
        XCTAssertTrue(page.app.frame.contains(bracket.frame), "\(side) is whole: \(bracket.frame)")
      }
    }
    let (opening, closing) = (page.text(containing: "["), page.text(containing: "]"))
    XCTAssertGreaterThan(closing.frame.minY, opening.frame.maxY, "it closes on the last line")
    page.bringToTheMiddle(opening)
    keepScreenshot(of: page.app, "call, asking again, largest text")
  }

  @MainActor
  func testWhileItLoadsItHoldsItsPlace() {
    let page = openCall("callLoading")
    let title = page.text(containing: "The Call")
    expect(title, "the title")
    XCTAssertTrue(page.isSomethingDrawn(under: title), "the Call's place")
    XCTAssertFalse(page.heading("Wear this").exists, "the verb")
    keepScreenshot(of: page.app, "call, loading")
  }

  @MainActor
  func testAnotherHourIsAskedForOnce() {
    let page = openCall("callConfident")
    page.button("Tomorrow, 6:15 AM").tapAtRest()
    expect(page.heading("When"), "the sheet")
    let now = page.button(beginning: "Now")
    XCTAssertFalse(now.isEnabled, "Now, tomorrow")
    let last = page.button("Other time").frameAtRest()
    XCTAssertEqual(page.timePicker.frame.midY, last.midY, accuracy: 2, "the time is on its own row")
    keepScreenshot(of: page.app, "the hour's sheet")
    // A row wider than the sheet widens the whole sheet, past both its edges.
    let inside = page.app.frame.insetBy(dx: 20, dy: 0)
    for name in ["Today", "Tomorrow", "Show this hour"] {
      let frame = page.button(name).frame
      XCTAssertGreaterThanOrEqual(frame.minX, inside.minX, "\(name) starts inside the sheet")
      XCTAssertLessThanOrEqual(frame.maxX, inside.maxX, "\(name) ends inside the sheet")
    }
    page.button("Today").tapAtRest()
    now.tapAtRest()
    XCTAssertTrue(page.button("Tomorrow, 6:15 AM").exists, "nothing asked yet")
    page.button("Show this hour").tapAtRest()
    expect(page.button("Today, 9:30 AM"), "the new hour")
  }

  @MainActor
  func testTheOtherWhyNotsWaitBehindOneButton() {
    let page = openCall("callConfident")
    let first = page.button("Why not the Houdini Jacket?")
    page.bringToTheMiddle(first)
    first.tapAtRest()
    expect(page.text(containing: "You marked the Houdini Jacket too much twice"), "the answer")
    let more = page.button("2 more why-nots")
    page.bringToTheMiddle(more)
    XCTAssertFalse(page.button("Why not the Trail Cap?").exists)
    more.tapAtRest()
    expect(page.button("Why not the Trail Cap?"), "the last one")
    XCTAssertTrue(more.waitForNonExistence(timeout: .change), "no more to show")
    keepScreenshot(of: page.app, "why-nots")
  }
}
