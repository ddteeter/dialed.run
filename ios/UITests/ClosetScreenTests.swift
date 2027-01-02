import DialedDomain
import XCTest

/// The closet's grid and its other states (iOS-2 items 2 and 15; design 415).
final class ClosetScreenTests: XCTestCase {
  @MainActor
  func testAPieceIsOneStopThatSaysItsRecord() {
    // The grid's two columns become one at a large size, so this tile moves.
    let large = launchStubbed("closetFull", on: "closet", size: "UICTContentSizeCategoryAccessibilityM")
    let larger = textAtALargeSize(large, "Patagonia Houdini Jacket")
    let page = launchStubbed("closetFull", on: "closet")
    expect(page.heading("Closet, 3 pieces"), "the count")
    let halfZip = page.piece("Janji Rover Half-zip")
    expect(halfZip, "the half-zip")
    XCTAssertTrue(halfZip.label.contains("8 of 9 runs dialed"), halfZip.label)
    XCTAssertTrue(halfZip.label.contains("Most dialed"), halfZip.label)
    XCTAssertFalse(page.piece("Nike Pegasus 41").exists, "a retired piece")
    keepScreenshot(of: page.app, "closet")
    checkScreen(page.app, .closet, state: "closet", larger: larger)
  }

  /// VoiceOver finds a tile where it is drawn: a column wide, round its own
  /// name, and never over the tile beside it. At the default size in every run:
  /// at the largest, the tiles are too high to be on the screen together.
  @MainActor
  func testATileIsHeardWhereItIsDrawn() {
    let page = launchStubbed("closetFull", on: "closet", size: "UICTContentSizeCategoryL")
    let names = ["Janji Rover Half-zip", "Tee", "Patagonia Houdini Jacket"]
    expect(page.piece(names[0]), "the half-zip")
    let frames = names.map { page.piece($0).frame }
    let column = (page.app.frame.width - 2 * 20 - 12) / 2
    for (name, frame) in zip(names, frames) {
      XCTAssertEqual(frame.width, column, accuracy: 1, "\(name), as wide as its column")
      let words = page.nameOfPiece(name).frame
      XCTAssertTrue(frame.contains(words), "\(name), round its name")
    }
    for (index, frame) in frames.enumerated() {
      for other in frames[(index + 1)...] {
        XCTAssertFalse(frame.intersects(other), "\(names[index]), clear of the others")
      }
    }
  }

  @MainActor
  func testTheFiltersNarrowTheClosetAndLetItGo() {
    let page = launchStubbed("closetFull", on: "closet")
    expect(page.button("Filter"), "Filter")
    let behind = pageBehind(page.app, .closet)
    page.button("Filter").tapAtRest()
    expect(page.button("Tops, 2"), "Tops")
    keepScreenshot(of: page.app, "closet filters")
    checkScreen(page.app, .closet, state: "closet-filters", over: behind)
    page.button("Tops, 2").tapAtRest()
    page.button("Covered, 1").tapAtRest()
    page.button("Close").tapAtRest()
    expect(page.heading("Closet, 1, Tops"), "one of the tops")
    keepScreenshot(of: page.app, "closet, filtered")
    checkScreen(page.app, .closet, state: "closet-filtered")
    page.button("Filter, 2").tapAtRest()
    page.button("Partial, 1").tapAtRest()
    page.button("Close").tapAtRest()
    expect(page.text(containing: "Nothing in your closet matches these filters."), "no match")
    keepScreenshot(of: page.app, "closet, no match")
    checkScreen(page.app, .closet, state: "closet-no-match")
    page.button("Clear filters").tapAtRest()
    expect(page.heading("Closet, 3 pieces"), "all of them")
  }

  @MainActor
  func testTheTemperatureBarLeavesOutWhatIsNotKnownToWorkThere() {
    let page = launchStubbed("closetFull", on: "closet")
    page.button("Filter").tapAtRest()
    let lowest = page.control("Lowest")
    expect(lowest, "the lower thumb")
    let before = lowest.value as? String
    _ = lowest.frameAtRest()
    let start = lowest.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    let end = start.withOffset(CGVector(dx: page.app.frame.width * 0.4, dy: 0))
    page.app.move("a drag of the thumb") {
      start.press(forDuration: 0.1, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.1)
    }
    XCTAssertNotEqual(lowest.value as? String, before, "the drag moves the thumb")
    keepScreenshot(of: page.app, "closet filters, a range")
    page.button("Close").tapAtRest()
    expect(page.heading("Closet, 1 piece"), "the one piece that says where it works")
    expect(page.button("Filter, 1"), "one filter")
  }

  @MainActor
  func testWithNoRangesTheTemperatureFilterSaysUntested() {
    let page = launchStubbed("closetUntested", on: "closet")
    let behind = pageBehind(page.app, .closet)
    page.button("Filter").tapAtRest()
    expect(page.heading("Works at"), "the filter's name")
    XCTAssertTrue(page.heading("Untested").exists, "why there is no bar")
    XCTAssertFalse(page.control("Lowest").exists)
    keepScreenshot(of: page.app, "closet filters, no ranges")
    checkScreen(page.app, .closet, state: "closet-filters-no-ranges", over: behind)
  }

  /// At the default size in every run, where both tiles are on the screen.
  @MainActor
  func testSortedByMostDialedAWornPieceComesBeforeAnUnwornOne() {
    let page = launchStubbed("closetFull", on: "closet", size: "UICTContentSizeCategoryL")
    let jacket = page.piece("Patagonia Houdini Jacket")
    let tee = page.piece("Tee")
    expect(jacket, "the jacket")
    XCTAssertGreaterThan(jacket.frame.minY, tee.frame.minY, "by group, tops are first")
    page.button("Sort").tapAtRest()
    expect(page.button("Most dialed"), "the other order")
    page.button("Most dialed").tapAtRest()
    let isPicked = NSPredicate(format: "value == %@", "Most dialed")
    wait(for: [expectation(for: isPicked, evaluatedWith: page.button("Sort"))], timeout: .change)
    XCTAssertTrue(becomesTrue { jacket.frame.minY < tee.frame.minY }, "the worn one is first")
    keepScreenshot(of: page.app, "closet, most dialed first")
  }

  @MainActor
  func testRetiredPiecesAreShownWhenAskedFor() {
    let page = launchStubbed("closetFull", on: "closet")
    page.button("Filter").tapAtRest()
    let retired = page.control("Show retired (1)")
    expect(retired, "the switch")
    retired.tapAtRest()
    page.button("Close").tapAtRest()
    expect(page.heading("Closet, 4 pieces"), "the page with it")
    let behind = pageBehind(page.app, .closet)
    page.button("Filter").tapAtRest()
    expect(retired, "the switch, still on")
    keepScreenshot(of: page.app, "closet filters, retired")
    checkScreen(page.app, .closet, state: "closet-filters-retired", over: behind)
    page.button("Close").tapAtRest()
    expect(page.heading("Closet, 4 pieces"), "the retired one too")
    expect(page.button("Filter"), "it is not counted as a filter")
  }

  @MainActor
  func testAPressAndHoldOffersThePiecesOwnActions() {
    let page = launchStubbed("closetFull", on: "closet")
    let tile = page.piece("Janji Rover Half-zip")
    expect(tile, "the half-zip")
    tile.press(forDuration: 1)
    expect(page.button("Edit, opens the web"), "Edit")
    XCTAssertTrue(page.button("Delete, opens the web").exists)
    keepScreenshot(of: page.app, "closet, press and hold")
  }

  @MainActor
  func testAtTheLargestTextTheGridIsOneColumn() {
    let page = launchStubbed(
      "closetFull", on: "closet", .dark, size: "UICTContentSizeCategoryAccessibilityM"
    )
    let tile = page.piece("Janji Rover Half-zip")
    expect(tile, "the half-zip")
    XCTAssertGreaterThan(tile.frame.width, page.app.frame.width * 0.75)
    keepScreenshot(of: page.app, "closet, one column")
  }

  @MainActor
  func testAnEmptyClosetOffersTheFirstPiece() {
    let page = launchStubbed("closetEmpty", on: "closet")
    expect(page.heading("Closet, Nothing in here yet"), "the empty title")
    expect(page.button("Add a piece"), "Add a piece")
    keepScreenshot(of: page.app, "empty closet")
    checkScreen(page.app, .closet, state: "empty-closet")
  }

  @MainActor
  func testWithNoConnectionAndNoCopyThereIsOnlyTheReason() {
    let page = launchStubbed("closetOffline", on: "closet")
    expect(page.text(containing: "Your connection dropped."), "the reason")
    XCTAssertFalse(page.button("Add a piece").exists)
    keepScreenshot(of: page.app, "closet, offline")
    checkScreen(page.app, .closet, state: "closet-offline")
  }

  /// The wait is only drawn, so the picture is what shows it.
  @MainActor
  func testTryAgainOnAnEmptyClosetShowsThatItIsWorking() {
    let page = launchStubbed("closetOfflineThenSlow", on: "closet")
    let retry = page.button("Try again")
    expect(retry, "Try again")
    retry.tapAtRest()
    XCTAssertTrue(page.isSomethingDrawn(under: retry), "the tiles' places")
    XCTAssertTrue(page.text(containing: "Your connection dropped.").exists, "the reason, meanwhile")
    keepScreenshot(of: page.app, "closet, trying again")
  }

  @MainActor
  func testWithNoConnectionTheCopyOnThePhoneStays() {
    let page = launchStubbed("closetOffTheShelf", on: "closet")
    expect(page.text(containing: "Your connection dropped."), "the reason")
    expect(page.piece("Janji Rover Half-zip"), "the piece from the copy")
    keepScreenshot(of: page.app, "closet, from the copy")
    checkScreen(page.app, .closet, state: "closet-from-the-copy")
  }

  @MainActor
  func testTryAgainBringsThePhotosBackToo() {
    // In dark a tile with no photo is as dark as one with it.
    let page = launchStubbed("closetComesBack", on: "closet", .light)
    let jacket = page.piece("Patagonia Houdini Jacket")
    expect(page.text(containing: "Your connection dropped."), "the reason")
    XCTAssertTrue(page.bring(jacket, byItsPhoto: true), "the jacket, from the copy")
    keepScreenshot(of: page.app, "a photo that did not load")
    page.button("Try again").tapAtRest()
    XCTAssertTrue(
      page.text(containing: "Your connection dropped.").waitForNonExistence(timeout: .change),
      "the reason, gone"
    )
    XCTAssertTrue(page.bring(jacket, byItsPhoto: true), "the jacket")
    XCTAssertTrue(page.showsItsPhoto(jacket), "the jacket's photo")
    keepScreenshot(of: page.app, "the photo, after Try again")
  }

  @MainActor
  func testComingBackToTheAppReadsTheClosetAgain() {
    let page = launchStubbed("closetComesBack", on: "closet")
    let reason = page.text(containing: "Your connection dropped.")
    expect(reason, "the reason")
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(page.app.wait(for: .runningBackground, timeout: .homeScreen), "in the background")
    page.app.activate()
    XCTAssertTrue(reason.waitForNonExistence(timeout: .change), "the reason, gone")
  }

  @MainActor
  func testWhileItLoadsTheTilesHoldTheirPlaces() {
    let page = launchStubbed("closetLoading", on: "closet")
    expect(page.heading("Closet"), "the title")
    keepScreenshot(of: page.app, "closet, loading")
    checkScreen(page.app, .closet, state: "closet-loading")
  }
}
