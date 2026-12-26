import XCTest

/// Photos on a run's page and over the whole screen (design 413).
final class PhotoSpecimenTests: XCTestCase {
  @MainActor
  func testEachPhotoSaysItsPlaceAndWhetherItLoaded() {
    let page = launchSpecimen("photos", .light)
    XCTAssertTrue(page.button("Photo 1 of 3").waitForExistence(timeout: .change))
    page.button("Photo 1 of 3").swipeLeft()
    XCTAssertTrue(page.button("Photo 2 of 3 didn't load").waitForExistence(timeout: .change))
    keepScreenshot(of: page.app, "a photo that did not load")
  }

  @MainActor
  func testASwipeTurnsTheWholePhotosAndCloseEndsThem() {
    let page = launchSpecimen("photos", .light)
    open(page)
    keepScreenshot(of: page.app, "whole photo")
    page.window.swipeLeft()
    XCTAssertTrue(page.text("Photo 2 of 3").waitForExistence(timeout: .change))
    page.button("Close").tap()
    XCTAssertTrue(page.button("Close").waitForNonExistence(timeout: .change))
  }

  @MainActor
  func testATapBesideAWidePhotoOpensTheOneUnderTheFinger() {
    let page = launchSpecimen("photos", .light)
    XCTAssertTrue(page.button("Photo 1 of 3").waitForExistence(timeout: .change))
    page.button("Photo 1 of 3").swipeLeft()
    let second = page.button("Photo 2 of 3 didn't load")
    XCTAssertTrue(second.waitForExistence(timeout: .change))
    // The third is drawn, and wider than its place.
    second.swipeLeft()
    XCTAssertTrue(page.button("Photo 3 of 3").waitForExistence(timeout: .change))
    page.button("Photo 3 of 3").swipeRight()
    second.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
    XCTAssertTrue(page.button("Close").waitForExistence(timeout: .change))
    XCTAssertTrue(page.text("Photo 2 of 3").exists, "the one pressed")
  }

  @MainActor
  func testAPullDownClosesUnlessThePhotoIsZoomed() {
    let page = launchSpecimen("photos", .dark)
    open(page)
    // On the photo and not the window, whose top is the header: a finger that
    // starts there is no part of the pinch.
    let photo = page.shownPhoto("Photo 1 of 3")
    XCTAssertTrue(photo.waitForExistence(timeout: .change), "the photo, loaded")
    photo.pinch(withScale: 3, velocity: 3)
    page.window.swipeDown()
    expectToStay(page.button("Close"), "the zoomed photo's Close")
    keepScreenshot(of: page.app, "a zoomed photo, pulled down")
    photo.pinch(withScale: 0.1, velocity: -3)
    page.window.swipeDown()
    XCTAssertTrue(page.button("Close").waitForNonExistence(timeout: .change))
  }

  @MainActor
  private func open(_ page: SpecimenPage) {
    let first = page.button("Photo 1 of 3")
    XCTAssertTrue(first.waitForExistence(timeout: .change))
    first.tap()
    XCTAssertTrue(page.button("Close").waitForExistence(timeout: .change))
  }
}
