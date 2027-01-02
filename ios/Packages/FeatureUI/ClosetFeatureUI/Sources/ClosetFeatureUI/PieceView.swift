public import Closet
public import SwiftUI
import DialedDesignCore
import DialedDesignSystem
import DialedDomain

/// One piece of the closet (iOS-2 item 3). What changes it is on the website.
public struct PieceView<PhotoEdit: View>: View {
  @Environment(\.dismiss) private var dismiss
  @State private var model: PieceModel
  private let photoEdit: (PieceModel, PiecePage) -> PhotoEdit

  /// It keeps the first model it is given for as long as it is on screen.
  /// `photoEdit` stands under the piece's photo, or in its place where there is
  /// none, and changes it.
  public init(
    model: PieceModel,
    @ViewBuilder photoEdit: @escaping (PieceModel, PiecePage) -> PhotoEdit
  ) {
    _model = State(initialValue: model)
    self.photoEdit = photoEdit
  }

  public var body: some View {
    Screen(.pieceDetail, .pushed(CopyKey.piece(.title).text)) {
      if let cause = model.cause {
        StaleNotice(
          cause, age: nil, failures: model.failures, isLoading: model.isLoading, retry: load
        )
      }
      switch model.content {
      case .gone:
        Words(.piece(.gone), in: .quiet)
      case let .piece(page):
        PieceIdentity(page: page, open: open)
        PiecePhoto(page: page, model: model)
        // A photo is changed on the server, which has not answered yet.
        if !model.isPartial {
          photoEdit(model, page)
        }
        PieceStats(page: page)
        if model.isPartial, model.cause == nil {
          PieceSkeleton()
        } else {
          PieceMaking(page: page, open: open)
        }
        PieceActions(actions: page.actions, open: open)
      }
    }
    .task { await model.load() }
    .webPage($model.page) {
      Task { await model.pageClosed() }
    }
    .onChange(of: model.isDone) {
      if model.isDone {
        dismiss()
      }
    }
  }

  private func load() {
    Task { await model.load() }
  }

  private func open(_ page: PieceWebPage) {
    model.page = page
  }
}

/// What it is: its kind, its name, its shop's page and its colour.
private struct PieceIdentity: View {
  let page: PiecePage
  let open: (PieceWebPage) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: Space.step1) {
      WrapLine {
        MonoText(page.kind, .extraSmall, in: .muted)
        ForEach(page.tags, id: \.shown) { tag in
          Bracketed(tag, .extraSmall)
        }
      }
      .accessibilityElement(children: .combine)
      Heading(Forms(garment: page.name), .screen)
      if let shop = page.shop {
        shopPage(shop)
      }
      if let color = page.color {
        HStack(alignment: .firstTextBaseline, spacing: Space.step2) {
          Shade(page.shade)
          MonoText(color, .extraSmall, in: .quiet)
        }
      }
    }
  }

  @ViewBuilder private func shopPage(_ shop: PiecePage.Shop) -> some View {
    WebLink(.piece(.shopPage), site: shop.site.name) { open(.shop(shop.site.link)) }
    if let outcome = shop.outcome {
      MonoText(outcome, .extraSmall, in: .quiet, keepsCase: true)
    }
  }
}

private struct PiecePhoto: View {
  let page: PiecePage
  let model: PieceModel

  var body: some View {
    if let address = page.photo {
      VStack(alignment: .leading, spacing: Space.step2) {
        PhotoSlot(
          PhotoItem(id: "\(address)", read: model.reads) { try await model.photo(address) }, .square,
          place: PhotoPlace(0, of: 1)
        )
        if page.isChecking {
          VStack(alignment: .leading, spacing: Space.step1) {
            Bracketed(Forms(CopyKey.piece(.checking).text), .extraSmall)
            Words(.piece(.checkingWhy), .small, in: .quiet)
          }
          .accessibilityElement(children: .combine)
        }
      }
    }
  }
}

/// Its record, and the temperatures it works at.
private struct PieceStats: View {
  let page: PiecePage

  var body: some View {
    VStack(alignment: .leading, spacing: Space.step1) {
      MonoText(page.record, .medium)
      if let range = page.range {
        WrapLine {
          MonoText(Forms(range.words.text), in: .dialedText)
          Bracketed(range.degrees, in: .dialedText)
        }
        .accessibilityElement(children: .combine)
      } else if page.isUntested {
        Bracketed(Forms(CopyKey.piece(.untested).text), in: .muted)
      }
    }
    .padding(.vertical, Space.step3)
    .frame(maxWidth: .infinity, alignment: .leading)
    .overlay(alignment: .top) { Hairline() }
    .overlay(alignment: .bottom) { Hairline() }
  }
}

/// What it is made of, how, and where to correct it.
private struct PieceMaking: View {
  let page: PiecePage
  let open: (PieceWebPage) -> Void

  var body: some View {
    if page.madeOf != nil || !page.facts.isEmpty || page.correction != nil {
      VStack(alignment: .leading, spacing: Space.step3) {
        if let madeOf = page.madeOf {
          label(madeOf)
        }
        if !page.facts.isEmpty {
          WordLine(page.facts.map { WordLine.Part($0.words, in: $0.isLent ? .quiet : .ink) })
        }
        if let correction = page.correction {
          WebLink(.piece(.wrong)) { open(correction) }
        }
      }
    }
  }

  private func label(_ madeOf: PiecePage.MadeOf) -> some View {
    VStack(alignment: .leading, spacing: Space.step2) {
      MonoText(madeOf.title, .extraSmall, in: .muted, keepsCase: true)
        .accessibilityAddTraits(.isHeader)
        .accessibilityHeading(.h2)
      ForEach(madeOf.rows) { row in
        VStack(alignment: .leading, spacing: 0) {
          if let part = row.part {
            MonoText(Forms(part), .extraSmall, in: .muted)
          }
          Words(row.materials)
        }
        .accessibilityElement(children: .combine)
      }
      if let credit = madeOf.credit {
        MonoText(Forms(credit), .extraSmall, in: .muted)
      }
    }
  }
}

private struct PieceActions: View {
  let actions: [PiecePage.Action]
  let open: (PieceWebPage) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Hairline()
      ForEach(actions) { action in
        WebRow(action.words) { open(action.page) }
        Hairline()
      }
    }
  }
}

private struct PieceSkeleton: View {
  var body: some View {
    VStack(alignment: .leading, spacing: Space.step2) {
      Skeleton(TypeStep.monoXs, width: 96)
      Skeleton(TypeStep.body)
      Skeleton(TypeStep.body, width: 180)
    }
  }
}

private struct Hairline: View {
  var body: some View {
    Rectangle().fill(.role(.hairline)).frame(height: 1).accessibilityHidden(true)
  }
}

/// Short parts on one line, or one under the other where they do not fit.
private struct WrapLine<Content: View>: View {
  @ViewBuilder let content: Content

  var body: some View {
    WrappingRows(gap: Space.step2, rowGap: Space.step1) { content }
  }
}
