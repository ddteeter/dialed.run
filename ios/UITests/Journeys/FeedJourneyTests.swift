import XCTest

/// The following feed, read from the lane's own Worker (#1975, design 429).
final class FeedJourneyTests: XCTestCase {
  @MainActor
  func testARunnerReadsTheRunsOfThoseTheyFollow() async throws {
    let seed = try SeedClient()
    let account = try await seed.account(journey: "feed")
    _ = try await seed.seed("following-feed", for: account)

    let app = XCUIApplication()
    try app.launch(as: account)
    let page = AppPage(app: app)
    XCTAssertTrue(page.screen("feed").waitForExistence(timeout: .server), "the feed")

    // Every seeded run was dialed. The one shared last comes first, whenever it
    // was run.
    let posts = page.posts(saying: "Verdict: Dialed")
    let latest = posts.firstMatch
    XCTAssertTrue(latest.waitForExistence(timeout: .server), "the run shared last")
    XCTAssertTrue(latest.label.hasPrefix("@"), latest.label)
    let name = latest.label.prefix { $0 != "," }
    keepScreenshot(of: app, "the feed, from the server")

    app.move("a swipe up") { app.swipeUp() }
    let earlier = posts.matching(NSPredicate(format: "NOT label BEGINSWITH %@", String(name)))
      .firstMatch
    XCTAssertTrue(earlier.waitForExistence(timeout: .change), "the run shared first")
    keepScreenshot(of: app, "the feed, further down")

    // One more runner shares a run now, which only a second read can show.
    _ = try await seed.seed("followed-run", for: account)
    app.move("a flick down") { app.swipeDown(velocity: .fast) }
    // A swipe is too short: the feed springs back and reads nothing.
    app.move("a pull down") {
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25)).press(
        forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.8)),
        withVelocity: .default, thenHoldForDuration: 0.3
      )
    }
    XCTAssertTrue(
      becomesTrue(within: .server) { latest.exists && !latest.label.hasPrefix("\(name),") },
      "a run shared since the first read, at the top"
    )
    let newest = latest.label.prefix { $0 != "," }
    keepScreenshot(of: app, "the feed, pulled down")

    latest.tapAtRest()
    XCTAssertTrue(page.heading("\(newest)’s run").waitForExistence(timeout: .server), "the run's page")
    XCTAssertTrue(page.text(containing: "Trail tee").waitForExistence(timeout: .change), "what they wore")
    keepScreenshot(of: app, "one run, from the server")
  }

  /// The runner has a saved city, and enough others ran in its weather.
  @MainActor
  func testARunnerReadsWhatOthersWoreInTheirWeather() async throws {
    let seed = try SeedClient()
    let account = try await seed.account(journey: "conditions")
    _ = try await seed.seed("your-conditions", for: account)

    let app = XCUIApplication()
    try app.launch(as: account)
    let page = AppPage(app: app)
    XCTAssertTrue(page.screen("feed").waitForExistence(timeout: .server), "the feed")
    let matched = page.text(containing: "runners logged this")
    XCTAssertTrue(matched.waitForExistence(timeout: .server), "the match")
    XCTAssertTrue(page.text(containing: "Weather for ").exists, "the place")
    XCTAssertTrue(page.group(saying: "Tops, ").exists, "what they wore")
    keepScreenshot(of: app, "your conditions, from the server")
  }

  /// What floats over the feed stays readable over any photo (#1970).
  @MainActor
  func testPhotosScrollPastWhatFloatsOverThem() async throws {
    let seed = try SeedClient()
    let account = try await seed.account(journey: "feed-photos")
    _ = try await seed.seed("photo-feed", for: account)

    let app = XCUIApplication()
    try app.launch(as: account)
    let page = AppPage(app: app)
    XCTAssertTrue(page.screen("feed").waitForExistence(timeout: .server), "the feed")
    let posts = page.posts(saying: "Verdict: Dialed")
    XCTAssertTrue(posts.firstMatch.waitForExistence(timeout: .server), "a run")

    // A post is said as one stop that ends above its last row, whose credit is
    // said on the first post alone. So the row is measured there.
    let credit = page.button("Weather data provided by Visual Crossing, opens the web")
    XCTAssertTrue(credit.waitForExistence(timeout: .change), "the first post's credit")
    let lastRow = credit.frame.maxY - posts.firstMatch.frame.maxY
    XCTAssertGreaterThan(lastRow, 0, "the credit is under its post")

    // The end is where a swipe moves nothing.
    var seen: Set<String> = []
    var lowest = CGRect.null
    for step in 1 ... 40 {
      keepScreenshot(of: app, "photos, \(step)")
      let shown = posts.allElementsBoundByIndex
      seen.formUnion(shown.map { String($0.label.prefix { $0 != "," }) })
      let last = shown.last?.frame ?? .null
      if seen.count == 4, last == lowest {
        break
      }
      lowest = last
      app.swipeUp(velocity: .slow)
    }
    XCTAssertEqual(seen.count, 4, "the runners seen: \(seen.sorted())")
    let logRun = page.button("Log a run")
    XCTAssertTrue(logRun.isHittable, "Log a run")
    XCTAssertEqual(posts.allElementsBoundByIndex.last?.frame, lowest, "the end of the feed")
    XCTAssertLessThanOrEqual(
      lowest.maxY + lastRow, logRun.frame.minY, "the last run, clear of Log a run"
    )
  }
}
