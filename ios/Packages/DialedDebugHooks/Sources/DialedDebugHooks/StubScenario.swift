#if DEBUG
  import DialedClosetStore
  import DialedDomain
  import Foundation

  /// A state a screen test starts the app in, with answers made up here and no
  /// server (docs/ios/workplan/05-testing.md, section 4).
  public enum StubScenario: String, Sendable {
    /// Nobody is signed in, and any address and password will do.
    case signedOut
    /// The same, on a phone that is slow to say the browser sheet's data is
    /// gone.
    case websiteOpensLate
    /// And on one that never says it.
    case websiteStaysShut
    case wrongPassword
    case accountClosed
    case signInOffline
    case noUsername
    case newTerms
    case notSetUp
    case leaving
    /// The phone refuses to end the session, on a screen with Sign out.
    case signOutFails
    /// The server answers only newer versions.
    case tooOld
    case closetEmpty
    case closetOnePiece
    /// Pieces of each kind, with every tag and record a tile can have.
    case closetFull
    case closetLoading
    case closetOffline
    /// No signal, over a copy from an earlier start.
    case closetOffTheShelf
    /// The same, until the closet is asked for a second time. Its photos wait
    /// for that too.
    case closetComesBack

    var startsSignedIn: Bool {
      switch self {
      case .accountClosed, .signedOut, .signInOffline, .websiteOpensLate, .websiteStaysShut,
           .wrongPassword: false
      default: true
      }
    }

    var pieces: [ClosetPiece] {
      switch self {
      case .closetComesBack, .closetFull: Self.full
      case .closetEmpty: []
      default: Array(Self.full.prefix(1))
      }
    }

    /// What an earlier start of the app left on the phone.
    var saved: SavedCloset? {
      guard self == .closetOffTheShelf || self == .closetComesBack else { return nil }
      return SavedCloset(
        pieces: pieces, units: Self.units, readAt: Date(timeIntervalSince1970: 1_766_146_320)
      )
    }

    static let units = Units(temperature: .fahrenheit, distance: .miles)

    private static let full = [
      ClosetPiece(
        id: "1", name: "Rover Half-zip", brand: "Janji", category: "top", type: "halfZip",
        group: "tops", isRetired: false, isGeneric: false, isReading: false,
        worksAt: WorksAt(lowC: 3.3, highC: 7.8),
        record: .init(runs: 9, judged: 9, dialed: 8, metres: 82076), photo: nil
      ),
      ClosetPiece(
        id: "2", name: "Tee", brand: nil, category: "top", type: nil, group: "tops",
        isRetired: false, isGeneric: true, isReading: false, worksAt: nil, record: nil, photo: nil
      ),
      ClosetPiece(
        id: "3", name: "Houdini Jacket", brand: "Patagonia", category: "top", type: "jacket",
        group: "outer", isRetired: false, isGeneric: false, isReading: true, worksAt: nil,
        record: .init(runs: 1, judged: 0, dialed: 0, metres: 0),
        photo: .init(version: "1", isChecking: true)
      ),
      ClosetPiece(
        id: "4", name: "Pegasus 41", brand: "Nike", category: "shoes", type: "shoes",
        group: "shoes", isRetired: true, isGeneric: false, isReading: false, worksAt: nil,
        record: nil, photo: nil
      )
    ]
  }
#endif
