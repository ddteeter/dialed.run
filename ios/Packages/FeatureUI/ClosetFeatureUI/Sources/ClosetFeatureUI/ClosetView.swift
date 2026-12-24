public import Closet
public import SwiftUI
import DialedDesignCore
import DialedDesignSystem
import DialedDomain

/// The closet's grid (iOS-2 items 2 and 15).
public struct ClosetView: View {
  @Environment(\.scenePhase) private var phase
  @State private var model: ClosetModel

  /// It keeps the first model it is given for as long as it is on screen.
  public init(model: ClosetModel) {
    _model = State(initialValue: model)
  }

  public var body: some View {
    Screen(.closet, .tabRoot(model.title)) {
      if let notice = model.notice {
        StaleNotice(notice.cause, age: notice.age, failures: model.failures, retry: load)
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
        WebButton(.closet(.addPiece), .action, action: model.addPiece)
      case let .pieces(tiles):
        WebLink(.closet(.addPiece), action: model.addPiece)
          .frame(maxWidth: .infinity, alignment: .trailing)
        TileGrid {
          ForEach(tiles) { tile in PieceTile(tile, from: model) }
        }
      }
    }
    .task { await model.load() }
    .onChange(of: phase) { before, _ in
      if before == .background {
        refresh()
      }
    }
    .webPage($model.page, closed: refresh)
  }

  private func load() {
    Task { await model.load() }
  }

  private func refresh() {
    Task { await model.refresh() }
  }
}

private extension PieceTile {
  init(_ tile: ClosetTile, from model: ClosetModel) {
    self.init(
      tile.name, word: tile.word,
      photo: tile.photo.map { address in
        PhotoItem(id: "\(address)", read: model.reads) { try await model.photo(address) }
      },
      tags: tile.tags, record: tile.record, range: tile.range
    )
  }
}
