/// The order the closet is shown in: worn pieces, then retired ones, and in
/// each the groups in the website's order. Pieces of one group keep the order
/// they came in, and a group this build does not know is last.
public enum ClosetOrder {
  static let groups = ["tops", "bottoms", "outer", "hands_head", "shoes", "socks_extras"]

  public static func sorted(_ pieces: [ClosetPiece]) -> [ClosetPiece] {
    let places = [false, true].flatMap { isRetired in
      (groups + [nil]).map { (isRetired, $0) }
    }
    return places.flatMap { isRetired, group in
      pieces.filter { piece in
        piece.isRetired == isRetired && known(piece.group) == group
      }
    }
  }

  private static func known(_ group: String) -> String? {
    groups.first { $0 == group }
  }
}
