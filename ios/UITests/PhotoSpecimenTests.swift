import XCTest

/// Photos on a run's page and over the whole screen (design 413).
final class PhotoSpecimenTests: XCTestCase {
  @MainActor
  func testEachPhotoSaysItsPlaceAndWhetherItLoaded() {
    let page = launchSpecimen("photos", .light)
    XCTAssertTrue(page.button("Photo 1 of 3").waitForExistence(timeout: 5))
    page.button("Photo 1 of 3").swipeLeft()
    XCTAssertTrue(page.button("Photo 2 of 3 didn't load").waitForExistence(timeout: 5))
    keepScreenshot(of: page.app, "a photo that did not load")
  }

  @MainActor
  func testASwipeTurnsTheWholePhotosAndCloseEndsThem() {
    let page = launchSpecimen("photos", .light)
    open(page)
    keepScreenshot(of: page.app, "whole photo")
    page.window.swipeLeft()
    XCTAssertTrue(page.text("Photo 2 of 3").waitForExistence(timeout: 5))
    page.button("Close").tap()
    XCTAssertTrue(page.button("Close").waitForNonExistence(timeout: 5))
  }

  @MainActor
  func testATapBesideAWidePhotoOpensTheOneUnderTheFinger() {
    let page = launchSpecimen("photos", .light)
    XCTAssertTrue(page.button("Photo 1 of 3").waitForExistence(timeout: 5))
    page.button("Photo 1 of 3").swipeLeft()
    let second = page.button("Photo 2 of 3 didn't load")
    XCTAssertTrue(second.waitForExistence(timeout: 5))
    // The third is drawn, and wider than its place.
    second.swipeLeft()
    XCTAssertTrue(page.button("Photo 3 of 3").waitForExistence(timeout: 5))
    page.button("Photo 3 of 3").swipeRight()
    second.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
    XCTAssertTrue(page.button("Close").waitForExistence(timeout: 5))
    XCTAssertTrue(page.text("Photo 2 of 3").exists, "the one pressed")
  }

  @MainActor
  func testAPullDownClosesUnlessThePhotoIsZoomed() {
    let page = launchSpecimen("photos", .dark)
    open(page)
    // On the photo and not the window, whose top is the header: a finger that
    // starts there is no part of the pinch.
    let photo = page.image("Photo 1 of 3")
    photo.pinch(withScale: 3, velocity: 3)
    page.window.swipeDown()
    XCTAssertFalse(page.button("Close").waitForNonExistence(timeout: 2))
    keepScreenshot(of: page.app, "a zoomed photo, pulled down")
    photo.pinch(withScale: 0.1, velocity: -3)
    page.window.swipeDown()
    XCTAssertTrue(page.button("Close").waitForNonExistence(timeout: 5))
  }

  @MainActor
  private func open(_ page: SpecimenPage) {
    let first = page.button("Photo 1 of 3")
    XCTAssertTrue(first.waitForExistence(timeout: 5))
    first.tap()
    XCTAssertTrue(page.button("Close").waitForExistence(timeout: 5))
  }
}
