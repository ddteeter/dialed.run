import DialedAPI
import DialedDomain
import DialedTestSupport
import Feed
import Foundation
import Testing

@MainActor
final class ConditionsModelTests {
  private let source = ToldFeed()
  private let clock = SettableClock(runStart)
  private let portland = FeedPlace(
    spot: Spot(latitude: 45.52, longitude: -122.68),
    city: "Portland, Multnomah County, Oregon, United States"
  )
  private var gates = 0

  private func model() -> ConditionsModel {
    ConditionsModel(source: source, clock: clock, stale: 300) { [weak self] in self?.gates += 1 }
  }

  private func page(_ model: ConditionsModel) -> ConditionsPage? {
    guard case let .worn(page) = model.content else { return nil }
    return page
  }

  @Test func `with no city it asks where the runner runs, and asks for no weather`() async {
    let model = model()
    #expect(model.content == .finding)
    await model.appear()
    #expect(model.content == .noCity)
    #expect(model.place == nil)
    #expect(source.spots.isEmpty)
  }

  @Test func `a city with only its name has no weather yet`() async {
    source.place(.success(FeedPlace(spot: nil, city: "Oslo, Norway")))
    let model = model()
    await model.appear()
    #expect(model.content == .noWeather(
      why: Forms("No weather for Oslo, Norway yet. It shows after the first reading.")
    ))
    #expect(model.place == nil)
  }

  @Test func `a place with no reading yet is named`() async throws {
    source.place(.success(portland))
    let model = model()
    await model.appear()
    #expect(model.place == Forms("Weather for Portland, OR, United States"))
    #expect(model.content == .noWeather(why: Forms(
      "No weather for Portland, OR, United States yet. It shows after the first reading."
    )))
    #expect(try source.spots == [#require(portland.spot)])

    source.place(.success(FeedPlace(spot: portland.spot, city: nil)))
    await model.refresh()
    #expect(model.place == nil)
    #expect(model.content == .noWeather(
      why: Forms("No weather for where you are yet. It shows after the first reading.")
    ))
  }

  @Test func `too few runners says so, with no window and no bars`() async {
    source.place(.success(portland))
    source.worn(.success(worn(days: 14)))
    let model = model()
    await model.appear()
    let page = page(model)
    #expect(page?.isMatched == false)
    #expect(page?.same.shown == "Same conditions · Feels [41–47°] · damp")
    #expect(page?.headline.shown == "Not enough runs yet")
    let rest = "in two weeks, which is too few to show without showing who."
    #expect(page?.why == Forms(
      shown: "Fewer than five runners logged 44° and damp \(rest)",
      said: "Fewer than five runners logged 44 degrees and damp \(rest)"
    ))
    #expect(page?.bars.isEmpty == true)
    #expect(page?.summary == nil)
  }

  @Test func `a match says how many, how far back, and what they wore`() async {
    source.place(.success(portland))
    let groups = [
      WornGroup(name: .closetGroup(.tops), runners: 6, share: .all),
      WornGroup(name: .closetGroup(.shoes), runners: 3, share: .some)
    ]
    let matched = WornNow.Matched(runners: 6, groups: groups, summary: "All got it right in tee.")
    source.worn(.success(worn(matched: matched)))
    let model = model()
    await model.appear()
    let near = page(model)
    #expect(near?.isMatched == true)
    #expect(near?.same.said == "Same conditions, feels like 41 to 47 degrees, damp, 3 days")
    #expect(near?.headline.shown == "6 runners logged this")
    #expect(near?.why.shown == "In 44° and damp, in the last three days, wherever they were.")
    #expect(near?.summary == "All got it right in tee.")
    #expect(near?.bars.map(\.id) == ["Tops", "Shoes"])
    #expect(near?.bars.map(\.share) == [.all, .some])
    #expect(near?.bars.map(\.part) == [1, 0.5])
    #expect(near?.bars.last?.count == Forms(shown: "3/6", said: "3 of 6 runners"))

    source.worn(.success(worn(days: 14, matched: matched)))
    await model.refresh()
    #expect(page(model)?.why.shown
      == "In 44° and damp, wherever they were. Too few in three days, so this looks back two weeks.")
  }

  @Test(arguments: [false, true])
  func `a city set since is seen at once`(isAsked: Bool) async {
    let model = model()
    await model.appear()
    #expect(model.content == .noCity)
    source.place(.success(portland))
    // Only coming back does not take away the button for it.
    source.during {
      await #expect(model.content == (isAsked ? .finding : .noCity))
      await #expect(model.isLoading)
    }
    if isAsked {
      await model.refresh()
    } else {
      await model.appear()
    }
    #expect(model.place == Forms("Weather for Portland, OR, United States"))
    #expect(source.places == 2)
    #expect(!model.isLoading)
  }

  @Test func `a place's name comes only with its answer`() async {
    let model = model()
    await model.appear()
    source.place(.success(portland))
    source.worn(.failure(APIFailure.unreachable))
    await model.refresh()
    #expect(model.place == nil)
    #expect(model.content == .nothing)

    source.worn(.success(worn()))
    await model.refresh()
    source.place(.success(FeedPlace(spot: portland.spot, city: "Oslo, Norway")))
    source.worn(.failure(APIFailure.unreachable))
    await model.refresh()
    #expect(model.place == Forms("Weather for Portland, OR, United States"))
    #expect(page(model) != nil)
    #expect(model.notice == .failure(.connectionDropped))
  }

  @Test func `coming back reads again only once it is old`() async {
    source.place(.success(portland))
    let model = model()
    await model.appear()
    clock.time += 300
    await model.appear()
    #expect(source.places == 1)
    clock.time += 1
    await model.appear()
    #expect(source.places == 2)
  }

  @Test func `a read that fails says why, and keeps what is shown`() async {
    source.place(.failure(APIFailure.unreachable))
    let model = model()
    await model.appear()
    #expect(model.content == .nothing)
    #expect(model.notice == .failure(.connectionDropped))
    #expect(model.failures == 1)
    #expect(gates == 0)

    source.place(.success(portland))
    source.worn(.success(worn()))
    await model.appear()
    #expect(model.notice == nil)
    source.worn(.failure(APIFailure.unreadable(status: 500)))
    await model.refresh()
    #expect(page(model) != nil)
    #expect(model.notice == .failure(.ourEnd))
    #expect(model.failures == 2)
  }

  @Test func `a read that was called off is not a failure`() async {
    source.place(.failure(CancellationError()))
    let model = model()
    await model.appear()
    #expect(model.content == .finding)
    #expect(model.failures == 0)
  }

  @Test func `a refusal for something unfinished asks the root`() async {
    let body = #"{"code":"TERMS_NOT_ACCEPTED","status":403,"title":"No"}"#
    source.place(.failure(APIFailure(
      status: 403, contentType: "application/problem+json", body: Data(body.utf8)
    )))
    await model().appear()
    #expect(gates == 1)
  }

  @Test func `a city saved while it is being read is read after it`() async {
    let model = model()
    let saved = source.meanwhile { [source, portland] in
      source.place(.success(portland))
      await model.refresh()
    }
    await model.appear()
    await saved.value
    #expect(source.places == 2)
    #expect(model.place != nil)
  }

  @Test func `coming back while it is being read asks nothing more`() async {
    let model = model()
    let back = source.meanwhile { await model.appear() }
    await model.appear()
    await back.value
    #expect(source.places == 1)
  }
}
