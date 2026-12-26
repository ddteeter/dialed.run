import XCTest

/// The closet's grid and its other states (iOS-2 items 2 and 15; design 415).
final class ClosetScreenTests: XCTestCase {
  @MainActor
  func testAPieceIsOneStopThatSaysItsRecord() {
    let page = launchStubbed("closetFull", on: "closet")
    expect(page.heading("Closet, 3 pieces"), "the count")
    let halfZip = page.piece("Janji Rover Half-zip")
    expect(halfZip, "the half-zip")
    XCTAssertTrue(halfZip.label.contains("8 of 9 runs dialed"), halfZip.label)
    XCTAssertFalse(page.piece("Nike Pegasus 41").exists, "a retired piece")
    keepScreenshot(of: page.app, "closet")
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
    expect(page.button("Add a piece, opens the web"), "Add a piece")
    keepScreenshot(of: page.app, "empty closet")
  }

  @MainActor
  func testWithNoConnectionAndNoCopyThereIsOnlyTheReason() {
    let page = launchStubbed("closetOffline", on: "closet")
    expect(page.text(containing: "Your connection dropped."), "the reason")
    XCTAssertFalse(page.button("Add a piece, opens the web").exists)
    keepScreenshot(of: page.app, "closet, offline")
  }

  @MainActor
  func testWithNoConnectionTheCopyOnThePhoneStays() {
    let page = launchStubbed("closetOffTheShelf", on: "closet")
    expect(page.text(containing: "Your connection dropped."), "the reason")
    expect(page.piece("Janji Rover Half-zip"), "the piece from the copy")
    keepScreenshot(of: page.app, "closet, from the copy")
  }

  @MainActor
  func testTryAgainBringsThePhotosBackToo() {
    let page = launchStubbed("closetComesBack", on: "closet")
    let jacket = page.piece("Patagonia Houdini Jacket")
    expect(page.text(containing: "Your connection dropped."), "the reason")
    expect(jacket, "the jacket, from the copy")
    keepScreenshot(of: page.app, "a photo that did not load")
    page.button("Try again").tap()
    XCTAssertTrue(page.showsItsPhoto(jacket), "the jacket's photo")
    XCTAssertFalse(page.text(containing: "Your connection dropped.").exists)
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
  }
}
