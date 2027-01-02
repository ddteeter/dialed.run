public import Closet
public import DialedDesignSystem
public import DialedDomain
public import SwiftUI
import DialedDesignCore

/// The photo of a piece that a list names, if it has one.
public typealias ListedPhoto = @MainActor (AlreadyThere.Row) -> PhotoItem?

/// What Add a piece is handed by the closet it adds to.
public struct AddingHelp {
  /// The photos of the pieces it lists.
  public let photo: ListedPhoto
  /// Runs once a piece's photo has gone up, perhaps after Add a piece closed.
  public let photoLanded: @MainActor () async -> Void
}

/// The closet's grid (iOS-2 items 2 and 15).
public struct ClosetView<PhotoEdit: View, Adding: View>: View {
  @Environment(\.scenePhase) private var phase
  @State private var model: ClosetModel
  @State private var isFiltering = false
  private let piece: @MainActor (ClosetPiece, Units) -> PieceModel
  private let photoEdit: (PieceModel, PiecePage) -> PhotoEdit
  private let addPiece: @MainActor (ClosetModel.Adding, AddingHelp) -> Adding

  /// It keeps the first model it is given for as long as it is on screen.
  /// `piece` makes the model of the page it opens, `photoEdit` what changes the
  /// photo on it, and `adding` the screen that adds a piece.
  public init(
    model: ClosetModel, piece: @escaping @MainActor (ClosetPiece, Units) -> PieceModel,
    @ViewBuilder photoEdit: @escaping (PieceModel, PiecePage) -> PhotoEdit,
    @ViewBuilder adding: @escaping @MainActor (ClosetModel.Adding, AddingHelp) -> Adding
  ) {
    _model = State(initialValue: model)
    self.piece = piece
    self.photoEdit = photoEdit
    addPiece = adding
  }

  public var body: some View {
    Screen(.closet, .tabRoot(model.title)) {
      if let notice = model.notice {
        StaleNotice(
          notice.cause, age: notice.age, failures: model.failures, isLoading: model.isLoading,
          retry: load
        )
      }
      switch model.content {
      case .loading:
        TileGrid {
          ForEach(0 ..< 6, id: \.self) { _ in PieceTileSkeleton() }
        }
      case .nothing:
        EmptyView()
      case .empty:
        Words(.closet(.emptyWhy), in: .quiet)
        ActionButton(.closet(.addPiece), .action, action: model.add)
      case let .pieces(shelf):
        ShelfControls(model: model, shelf: shelf) { isFiltering = true }
        TileGrid {
          ForEach(shelf.tiles) { tile in
            PieceTileButton(
              PieceTile(tile, from: model),
              menu: tile.actions.map { item in
                WebAction(item.words, isDestructive: item.isDestructive) { model.page = item.page }
              }
            ) { model.open(tile.id) }
          }
        }
      }
    }
    .brandSheet(
      isPresented: $isFiltering, SheetTitle(CopyKey.closet(.filter).text), size: .resizable
    ) {
      if case let .pieces(shelf) = model.content {
        ClosetFilters(model: model, shelf: shelf)
      }
    }
    .task { await model.load() }
    .onChange(of: phase) { before, _ in
      if before == .background {
        refresh()
      }
    }
    .webPage($model.page, closed: refresh)
    .navigationDestination(item: $model.opened) { opened in
      // What was changed there shows here once it is left.
      PieceView(model: piece(opened.piece, opened.units), photoEdit: photoEdit)
        .onDisappear(perform: refresh)
    }
    .fullScreenCover(item: $model.adding, onDismiss: refresh) { adding in
      addPiece(adding, AddingHelp(photo: model.photo(of:), photoLanded: model.photoLanded))
    }
  }

  private func load() {
    Task { await model.load() }
  }

  private func refresh() {
    Task { await model.refresh() }
  }
}

private extension ClosetModel {
  func photo(of row: AlreadyThere.Row) -> PhotoItem? {
    row.photo.map { address in
      PhotoItem(id: "\(address)", read: reads) { try await self.photo(address) }
    }
  }
}

private extension PieceTile {
  init(_ tile: ClosetTile, from model: ClosetModel) {
    self.init(
      tile.name, word: tile.word,
      photo: tile.photo.map { address in
        PhotoItem(id: "\(address)", read: model.reads) { try await model.photo(address) }
      },
      badge: tile.badge, tags: tile.tags, record: tile.record, range: tile.range
    )
  }
}
