public import Feed
public import SwiftUI
import DialedDesignCore
import DialedDesignSystem
import DialedDomain

/// One shared run (iOS-2 item 9), in the website's order.
public struct EntryView: View {
  @Environment(\.dismiss) private var dismiss
  @State private var model: EntryModel
  private let gone: () -> Void

  /// It keeps the first model it is given for as long as it is on screen.
  /// `gone` runs when the run turns out not to be there any more.
  public init(model: EntryModel, gone: @escaping () -> Void) {
    _model = State(initialValue: model)
    self.gone = gone
  }

  public var body: some View {
    Screen(.entry, .pushed(CopyKey.entry(.title).text)) {
      if let notice = model.notice {
        StaleNotice(
          notice, age: nil, failures: model.failures, isLoading: model.isLoading, retry: load
        )
      }
      if let page = model.shown {
        RunBody(page: page, photos: photos(of: page), model: model)
      } else if model.notice == nil {
        PostSkeleton()
      }
    }
    .task { await model.load() }
    .onChange(of: model.isGone) {
      // The website goes back to the feed as well.
      gone()
      dismiss()
    }
    .webPage($model.page) {
      Task { await model.pageClosed() }
    }
    .fullScreenCover(item: $model.openPhoto) { opened in
      PhotoViewer(model.shown.map(photos) ?? [], from: opened.id) { model.openPhoto = nil }
    }
  }

  private func load() {
    Task { await model.load() }
  }

  private func photos(of page: EntryPage) -> [PhotoItem] {
    page.photos.map { address in
      PhotoItem(id: "\(address)", read: model.reads) { try await model.photo(address) }
    }
  }
}

private struct RunBody: View {
  let page: EntryPage
  let photos: [PhotoItem]
  let model: EntryModel

  var body: some View {
    VStack(alignment: .leading, spacing: Space.step1) {
      Heading(page.title)
      if let device = page.device {
        Words(Forms(device), .small, in: .quiet)
      }
    }
    if page.isUnderReview {
      NoticeBand(.entry(.hidden), .entry(.hiddenWhy), detail: .entry(.hiddenDelete))
    }
    PhotoPager(photos, open: model.open(photo:))
    RunStrip(
      page.when, PostStrip(page.distance, conditions: page.conditions, indoor: page.indoor),
      pace: page.pace, verdict: page.verdict
    ) {
      if page.isCredited {
        WeatherCredit()
      }
    }
    if page.isUnjudged {
      VerdictPrompt(.entry(.noVerdict), .entry(.addVerdict), action: model.judge)
    }
    ListSection(Forms(CopyKey.entry(.kit).text), page.pieces, style: .ruled) { piece in
      WornRow(
        piece.name, marks: piece.marks, kind: piece.kind, shop: piece.shop,
        openShop: model.openShop
      )
    }
    TagList(.entry(.tags), page.tags)
    WebRow(page.action.name) { model.open(page.action) }
  }
}
