public import Feed
public import SwiftUI
import DialedDesignCore
import DialedDesignSystem
import DialedDomain

/// The Feed tab (iOS-2 item 8): the runs of everyone the runner follows.
public struct FeedView: View {
  @Environment(\.scenePhase) private var phase
  @State private var model: FeedModel
  @State private var places = PostPlaces()
  private let pagesClosed: Int
  private let looks: Int
  private let entry: @MainActor (String) -> EntryModel

  /// It keeps the first model it is given for as long as it is on screen.
  /// `pagesClosed` counts the website's pages put away anywhere in the app, this
  /// screen's own among them, and the feed is read again after each. `looks`
  /// counts the looks at Apple Health, each of which may find a run. `entry`
  /// makes the model of a run's own page, from the run's id.
  public init(
    model: FeedModel, pagesClosed: Int, looks: Int, entry: @escaping @MainActor (String) -> EntryModel
  ) {
    _model = State(initialValue: model)
    self.pagesClosed = pagesClosed
    self.looks = looks
    self.entry = entry
  }

  public var body: some View {
    Screen(.feed, .tabRoot(Forms(CopyKey.feed(.title).text))) {
      top
      switch model.tab {
      case .following: Following(model: model, places: places)
      case .conditions:
        ConditionsView(
          model: model.conditions, setCity: model.setCity, openTheCall: model.openTheCall
        )
      }
    }
    .onScrollGeometryChange(for: Bool.self) { scroll in
      scroll.contentOffset.y + scroll.contentInsets.top < 1
    } action: { _, isAtTop in
      model.isAtTop = isAtTop
    }
    .onScrollPhaseChange { _, phase in
      places.isMoving = phase != .idle
    }
    .refreshable { await model.refresh() }
    .task(id: phase) {
      if phase == .active {
        await model.appear()
      }
    }
    .onChange(of: pagesClosed) { reload() }
    .onChange(of: looks) { Task { await model.readWaitingRun() } }
    .webPage($model.page)
    .webPage($model.runPage)
    .navigationDestination(item: $model.opened) { id in
      EntryView(model: entry(id), gone: reload)
    }
  }

  /// What is over the posts, always laid out. The notice is last in it, so its
  /// place is in view for as long as the end of this is.
  private var top: some View {
    VStack(alignment: .leading, spacing: Space.step5) {
      WebLink(.feed(.findARunner), action: model.findARunner)
        .frame(maxWidth: .infinity, alignment: .trailing)
      ViewTabs(
        FeedTab.allCases.map { .init($0, $0.name, edge: $0 == .following ? .action : .teal) },
        picked: $model.tab
      )
      if let words = model.readyToLog {
        ReadyRow(words, action: model.logWaitingRun)
      }
      if model.tab == .following, let notice = model.noticePlace.shown {
        StaleNotice(
          notice.cause, age: nil, failures: notice.failures, isLoading: model.isLoading,
          retry: reload
        )
      }
    }
    .onGeometryChange(for: Bool.self) { top in
      // How far the feed is scrolled, measured from the top of this.
      guard let window = top.bounds(of: .scrollView) else { return true }
      return window.minY < top.size.height
    } action: { isInView in
      model.noticePlace.isInView = isInView
    }
  }

  private func reload() {
    Task { await model.reload() }
  }
}

/// The runs of everyone the runner follows.
private struct Following: View {
  let model: FeedModel
  let places: PostPlaces

  var body: some View {
    if let line = model.line {
      VStack(alignment: .leading, spacing: Space.step2) {
        MatchBlock(line.same, headline: nil, sentence: line.sentence, isMatched: true)
        WeatherCredit(isRepeat: isCreditOnAPost)
      }
    }
    switch model.content {
    case .loading:
      ForEach(0 ..< 2, id: \.self) { _ in PostSkeleton() }
    case .nothing:
      EmptyView()
    case let .nobody(followsSomeone):
      NobodyYet(followsSomeone: followsSomeone, findARunner: model.findARunner) {
        model.tab = .conditions
      }
    case let .posts(tiles):
      Posts(tiles: tiles, model: model, places: places)
    }
  }

  /// A post says the credit, so the line only draws it.
  private var isCreditOnAPost: Bool {
    guard case let .posts(tiles) = model.content else { return false }
    return tiles.contains(where: \.isCredited)
  }
}

private struct NobodyYet: View {
  let followsSomeone: Bool
  let findARunner: () -> Void
  let seeConditions: () -> Void

  var body: some View {
    Heading(Forms(
      shown: "[\(CopyKey.feed(.nobodyYet).text)]", said: CopyKey.feed(.nobodyYet).text
    ), .state)
    Words(.feed(.nobodyPosted), TypeStep.lead)
    Words(.feed(followsSomeone ? .noneShared : .followSomeone), in: .quiet)
    WebButton(.feed(.findARunner), .ink, action: findARunner)
    TextButton(.conditions(.meanwhile), action: seeConditions)
  }
}

private struct Posts: View {
  private enum Part {
    case foot
  }

  let tiles: [PostTile]
  let model: FeedModel
  let places: PostPlaces

  var body: some View {
    ScrollViewReader { page in
      column.onChange(of: tiles.map(\.id)) { old, new in
        // At the top nothing is held, so new runs are seen.
        if !model.isAtTop, let held = places.held(from: old, to: new) {
          places.keep(held) { page.scrollTo(held.id, anchor: held.anchor) }
        }
      }
      .onChange(of: model.pagingPlace.shown.failures) { old, new in
        // The reason is under the button, where Log a run would cover it. It is
        // laid out only after this change.
        if new > old, !places.isMoving {
          Task { page.scrollTo(Part.foot, anchor: .bottom) }
        }
      }
    }
  }

  /// Every post is laid out. A lazy column guesses the heights it has not drawn,
  /// and part of the way down it sometimes never settled, so the app stopped
  /// answering. A slot far from view lets its photo go, which is what costs.
  private var column: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(tiles) { tile in
        VStack(spacing: 0) {
          if tile.id != tiles.first?.id {
            PostBand()
          }
          PostCard(tile, from: model, isCreditHeard: tile.id == credited)
        }
        .onGeometryChange(for: PostPlace?.self) { PostPlace($0) } action: { place in
          places.put(tile.id, at: place)
        }
        .onDisappear { places.put(tile.id, at: nil) }
      }
      if model.more != .nothing {
        VStack(alignment: .leading, spacing: 0) {
          PostBand()
          foot.padding(.vertical, Space.step6)
        }
        .id(Part.foot)
        .onGeometryChange(for: Bool.self) { PostPlace($0)?.isInView == true } action: { isInView in
          model.pagingPlace.isInView = isInView
        }
        .onDisappear { model.pagingPlace.isInView = false }
      }
    }
  }

  /// The credit is on every card, and heard on the first alone.
  private var credited: String? {
    tiles.first(where: \.isCredited)?.id
  }

  @ViewBuilder private var foot: some View {
    switch model.more {
    case .nothing:
      EmptyView()
    case .offered:
      ControlAction(model.pagingPlace.shown, ifItFails: .feed(.notMore), run: showMore) {
        SubmitButton(
          ButtonWords(.feed(.showMore), working: .feed(.showingMore)), .secondary,
          isSending: model.pagingPlace.shown.isSending, action: showMore
        )
      }
    case .end:
      MonoText(Forms(CopyKey.feed(.end).text), .extraSmall, in: .quiet)
        .frame(maxWidth: .infinity)
    }
  }

  private func showMore() {
    Task { await model.showMore() }
  }
}

private extension PostCard where Credit == WeatherCredit? {
  init(_ tile: PostTile, from model: FeedModel, isCreditHeard: Bool) {
    self.init(
      PostAuthor(
        tile.name, initial: tile.initial, posted: tile.posted, device: tile.device, tag: tile.tag,
        verdict: tile.verdict
      ),
      photo: tile.photo.map { address in
        PhotoItem(id: "\(address)", read: model.reads) { try await model.photo(address) }
      },
      place: tile.place,
      strip: PostStrip(tile.distance, conditions: tile.conditions, indoor: tile.indoor),
      said: tile.said,
      menu: [PostAction(tile.action.name) { model.openAction(of: tile) }]
    ) {
      model.opened = tile.id
    } credit: {
      if tile.isCredited {
        WeatherCredit(.label, isRepeat: !isCreditHeard)
      }
    }
  }
}
