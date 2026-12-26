public import DialedDomain
public import DialedMedia

/// One piece in the grid, in the words it is drawn and said in.
public struct ClosetTile: Equatable, Identifiable, Sendable {
  public let id: String
  public let name: String
  /// Drawn where there is no photo.
  public let word: CopyKey?
  public let photo: PhotoAddress?
  public let tags: [Forms]
  /// How often it was dialed, then how far it has run once that is anything.
  public let record: [Forms]
  /// The temperatures it works at, once they are known.
  public let range: Forms?

  init(_ piece: ClosetPiece, in units: Units) {
    id = piece.id
    name = piece.label
    word = piece.word
    photo = piece.photo.map { .piece(id: piece.id, size: .card, version: $0.version) }
    tags = Self.tags(of: piece)
    let metres = piece.record?.metres ?? 0
    let distance = metres > 0 ? Distance(metres: metres).wholeForms(in: units.distance) : nil
    record = [piece.dialed, distance].compactMap(\.self)
    range = piece.worksAt?.forms(in: units.temperature)
  }

  private static func tags(of piece: ClosetPiece) -> [Forms] {
    let checking = Forms(
      shown: CopyKey.closet(.checking).text, said: CopyKey.closet(.checkingSaid).text
    )
    return [
      piece.isGeneric ? Forms(CopyKey.closet(.generic).text) : nil,
      piece.isReading ? Forms(CopyKey.closet(.reading).text) : nil,
      piece.photo?.isChecking == true ? checking : nil
    ].compactMap(\.self)
  }
}
