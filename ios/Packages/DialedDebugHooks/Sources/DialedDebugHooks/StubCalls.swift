#if DEBUG
  import Call
  import DialedAPI
  import DialedDomain
  import Foundation
  import Synchronization

  /// How many times `callFirst` was asked, since the app started.
  private let firstCallAsks = Mutex(0)

  extension StubServices {
    func call(_ ask: CallAsk) async throws -> CallAnswer {
      switch scenario {
      case .callLearning: .count(.learning(remaining: 11, hasVerdicts: true))
      case .callFirst:
        if isFirstAsk() {
          .count(.learning(remaining: 1, hasVerdicts: true))
        } else {
          .call(.confident(ask))
        }
      case .callNoneCounted: .count(.learning(remaining: 15, hasVerdicts: true))
      case .callBorrowed: .call(.borrowed(ask))
      case .callNoForecast: .call(.noForecast(ask))
      // The condition is only for the second of the two.
      case .callLoading,
           .callThenLoading where ask != CallAsk(): try await wait()
      case .callOffline: throw APIFailure.unreachable
      case .callThenOffline where ask != CallAsk(): throw APIFailure.unreachable
      default: .call(.confident(ask))
      }
    }

    private func isFirstAsk() -> Bool {
      firstCallAsks.withLock { asks in
        asks += 1
        return asks == 1
      }
    }

    private func wait() async throws -> CallAnswer {
      try await Task.sleep(for: .seconds(600))
      throw APIFailure.unreachable
    }
  }

  private extension CallCount {
    static func learning(remaining: Int, hasVerdicts: Bool) -> CallCount {
      CallCount(
        title: "Until your first Call", remaining: remaining,
        noun: remaining == 1 ? "more verdict" : "more verdicts", threshold: 15, hasVerdicts: hasVerdicts,
        coverage: remaining == 15 ? [] : CoverageRung.three
      )
    }
  }

  private extension CoverageRung {
    static let three = [(0, 1), (5, 0), (10, 3)].map { floorC, verdicts in
      let band = Band(containing: Temperature(celsius: floorC))
      return CoverageRung(floorC: floorC, band: band.forms(in: .fahrenheit), verdicts: verdicts)
    }
  }

  private extension TheCall {
    static func confident(_ ask: CallAsk) -> TheCall {
      answer(
        ask,
        CallHeadline(
          verb: "Wear this",
          title: Forms(shown: "CONFIDENT · [9 RUNS] IN BAND", said: "Confident, 9 runs in band"),
          body: nil, noForecast: nil
        ),
        reading: damp, paragraph: "You've been too cold twice in this band.",
        whyNots: ["Houdini Jacket", "Merino Tee", "Split Shorts", "Wool Gloves", "Trail Cap"]
      )
    }

    static func borrowed(_ ask: CallAsk) -> TheCall {
      answer(
        ask,
        CallHeadline(
          verb: "Probably wear", title: Forms("Borrowed call"),
          body: Forms(
            shown: "You've logged 1 run at feels 32–41°. This comes from other runners, not from you.",
            said: """
            You've logged 1 run at feels like 32 to 41 degrees. This comes from other runners, not \
            from you.
            """
          ),
          noForecast: nil
        ),
        reading: damp, whyNots: ["Houdini Jacket"]
      )
    }

    static func noForecast(_ ask: CallAsk) -> TheCall {
      let runs = Forms(shown: "PROBABLE · 22 RUNS", said: "Probable, 22 runs")
      return answer(
        ask,
        CallHeadline(verb: "Probably wear", title: runs, body: nil, noForecast: runs),
        reading: nil, whyNots: []
      )
    }

    private static let damp = Reading(
      feels: Forms(shown: "Feels 36° damp", said: "Feels 36 degrees, damp"),
      air: Forms(shown: "AIR 41°", said: "Air 41 degrees")
    )

    /// The lines as the server sends them, with its brackets.
    private static let kit = [
      Piece(
        id: "1", name: "Janji Rover Half-zip",
        line: Forms(
          shown: "DIALED [8 OF 9] · [32–41°]", said: "Dialed 8 of 9, 32 to 41 degrees"
        )
      ),
      Piece(
        id: "2", name: "Tracksmith Session Tights",
        line: Forms(
          shown: "NOT ENOUGH [twice] · [32–41°]", said: "Not enough twice, 32 to 41 degrees"
        )
      ),
      Piece(id: "3", name: nil, line: Forms(shown: "NO VERDICTS YET", said: "No verdicts yet"))
    ]

    private static func answer(
      _ ask: CallAsk, _ headline: CallHeadline, reading: Reading?, paragraph: String? = nil,
      whyNots: [String]
    ) -> TheCall {
      let usual = ClockTime("06:15")
      let asked: ClockTime? =
        switch ask.time {
        case let .clock(time): time
        case .now: ClockTime("09:30")
        case nil: usual
        }
      // A time written wrong above shows as 4:00, which no screen test expects.
      let time = asked ?? ClockTime.settable.lowerBound
      return TheCall(
        hour: CallHour(day: ask.day ?? .tomorrow, time: time, isUTC: false), usual: usual,
        effort: ask.effort ?? .easy, unit: .fahrenheit, headline: headline, reading: reading,
        pieces: kit, paragraph: paragraph,
        // The two come together: both are of a Call that has everything.
        runners: paragraph == nil ? nil : RunnersMatched(matched: 7, dialed: 4, windowDays: 3),
        whyNots: whyNots.map { name in
          WhyNot(
            id: name, question: "Why not the \(name)?",
            answer: "You marked the \(name) too much twice in this band."
          )
        },
        coverage: CoverageRung.three
      )
    }
  }
#endif
