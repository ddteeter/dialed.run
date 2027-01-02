import DialedDesignCore
import DialedDesignSystem
import DialedDomain
import Feed
import SwiftUI

/// Your conditions (iOS-2 item 19): the feed's other view.
struct ConditionsView: View {
  @Environment(\.scenePhase) private var phase
  let model: ConditionsModel
  let setCity: () -> Void
  let openTheCall: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: Space.step5) {
      if let notice = model.notice {
        StaleNotice(
          notice, age: nil, failures: model.failures, isLoading: model.isLoading, retry: refresh
        )
      }
      if let place = model.place {
        MonoText(place, .extraSmall, in: .muted)
      }
      switch model.content {
      case .finding:
        if model.notice == nil {
          Finding()
        }
      case .nothing:
        EmptyView()
      case .noCity:
        Heading(CopyKey.conditions(.whereDoYouRun), .state)
        Words(.conditions(.setYourCityWhy), TypeStep.lead)
        WebButton(.conditions(.setYourCity), .ink, action: setCity)
      case let .noWeather(why):
        Heading(CopyKey.conditions(.noWeather), .state)
        Words(why, TypeStep.lead)
        openCall
      case let .worn(page):
        Worn(page: page)
        if !page.isMatched {
          Words(.conditions(.ownRecord), in: .quiet)
          openCall
        }
        WeatherCredit()
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .task(id: phase) {
      if phase == .active {
        await model.appear()
      }
    }
  }

  private var openCall: some View {
    ActionButton(.conditions(.openTheCall), .secondary, action: openTheCall)
  }

  private func refresh() {
    Task { await model.refresh() }
  }
}

/// "[Finding weather]", whose brackets breathe.
private struct Finding: View {
  var body: some View {
    let words = CopyKey.conditions(.finding).text
    Heading(Forms(shown: "[\(words)]", said: words), .state).breathes()
  }
}

private struct Worn: View {
  let page: ConditionsPage

  var body: some View {
    MatchBlock(
      page.same, headline: page.headline, sentence: page.why, isMatched: page.isMatched
    )
    ListSection(Forms(CopyKey.conditions(.whatTheyWore).text), page.bars) { bar in
      ShareBar(bar.name, bar.share, count: bar.count, part: bar.part)
    }
    if let summary = page.summary {
      Words(Forms(summary))
    }
  }
}
