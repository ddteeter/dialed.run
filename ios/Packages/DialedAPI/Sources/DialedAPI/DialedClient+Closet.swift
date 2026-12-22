public import DialedDomain
import Foundation

public extension DialedClient {
  /// Every piece in the runner's closet, the retired ones too.
  func closet() async throws -> [ClosetPiece] {
    let page = try await answered {
      try await api.closet(query: .init(includeRetired: ._true)).ok.body.json
    }
    return page.data.map(ClosetPiece.init(sent:))
  }
}

private extension ClosetPiece {
  init(sent piece: Components.Schemas.ClosetPieceSummary) {
    self.init(
      id: piece.id, name: piece.name, brand: piece.brand,
      category: Self.word(piece.category.value2), type: piece._type,
      group: Self.word(piece.group.value2), isRetired: piece.retired, isGeneric: piece.generic,
      isReading: piece.reading, worksAt: WorksAt(lowC: piece.range?.lowC, highC: piece.range?.highC),
      record: piece.record.map(Record.init(sent:)), photo: piece.photo.map(Photo.init(sent:))
    )
  }

  /// A word the contract leaves open. Any string is one, so it is always
  /// there, though its generated type cannot say so.
  static func word(_ sent: String?) -> String {
    [sent].compactMap(\.self).joined()
  }
}

private extension ClosetPiece.Record {
  init(sent record: Components.Schemas.ClosetPieceSummary.RecordPayload) {
    self.init(
      runs: record.runCount, judged: record.verdictCount, dialed: record.dialedCount,
      metres: record.mileageM
    )
  }
}

private extension ClosetPiece.Photo {
  /// The version is in the photo's address, and nowhere else.
  init(sent photo: Components.Schemas.ClosetPhoto) {
    let query = URLComponents(string: photo.card)?.queryItems
    self.init(version: query?.first { $0.name == "v" }?.value, isChecking: photo.checking)
  }
}
