/// One piece of the runner's closet, as the API answers it. A word the
/// contract leaves open, such as a category added since this build, is kept
/// as it was sent.
public struct ClosetPiece: Codable, Equatable, Identifiable, Sendable {
  /// What the piece has done so far.
  public struct Record: Codable, Equatable, Sendable {
    public let runs: Int
    /// The runs that have a verdict.
    public let judged: Int
    public let dialed: Int
    public let metres: Double

    public init(runs: Int, judged: Int, dialed: Int, metres: Double) {
      self.runs = runs
      self.judged = judged
      self.dialed = dialed
      self.metres = metres
    }
  }

  public struct Photo: Codable, Equatable, Sendable {
    /// Changes when the photo is replaced.
    public let version: String?
    /// Until it has been checked, other runners cannot see it.
    public let isChecking: Bool

    public init(version: String?, isChecking: Bool) {
      self.version = version
      self.isChecking = isChecking
    }
  }

  public let id: String
  public let name: String
  public let brand: String?
  public let category: String
  public let type: String?
  public let group: String
  public let isRetired: Bool
  /// One of the starters, not yet named as a product.
  public let isGeneric: Bool
  /// Its link is still being read.
  public let isReading: Bool
  public let worksAt: WorksAt?
  /// Nothing before its first run.
  public let record: Record?
  public let photo: Photo?

  public init(
    id: String, name: String, brand: String?, category: String, type: String?, group: String,
    isRetired: Bool, isGeneric: Bool, isReading: Bool, worksAt: WorksAt?, record: Record?,
    photo: Photo?
  ) {
    self.id = id
    self.name = name
    self.brand = brand
    self.category = category
    self.type = type
    self.group = group
    self.isRetired = isRetired
    self.isGeneric = isGeneric
    self.isReading = isReading
    self.worksAt = worksAt
    self.record = record
    self.photo = photo
  }

  /// What it is called: "Janji Rover Half-zip", or a starter's name alone.
  public var label: String {
    guard let brand, !isGeneric else { return name }
    return "\(brand) \(name)"
  }

  /// The word drawn where it has no photo: its type, or else its category.
  /// Nothing for ones this build does not know.
  public var word: CopyKey? {
    type.flatMap(CopyKey.garmentType) ?? CopyKey.garmentCategory(category)
  }
}
