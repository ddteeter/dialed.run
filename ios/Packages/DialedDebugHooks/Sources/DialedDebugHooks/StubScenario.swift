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
    /// A piece that has not been worn, and says nothing of where it works.
    case closetUntested
    case closetLoading
    case closetOffline
    /// The same, and the next try takes its time.
    case closetOfflineThenSlow
    /// No signal, over a copy from an earlier start.
    case closetOffTheShelf
    /// The same, until the closet is asked for a second time. Its photos wait
    /// for that too.
    case closetComesBack
    /// A run at each step of logging it.
    case logNoDistance
    case logKit
    case logKitNoSuggestion
    case logKitUnconfirmed
    case logKitWaitingForWeather
    case logEmptyCloset
    case logVerdict
    case logVerdictUnconfirmed
    case logOffline
    case logRefused
    /// Each save is refused for want of a connection.
    case logSavesOffline
    /// Log a run, over the closet.
    case runsNoHealth
    case runsNotSetUp
    case runsNoneYet
    case runsReady
    /// Two pages of posts, with each part a card can have and lack.
    case feedFull
    case feedNobody
    /// The runner follows people, and none has shared a run.
    case feedQuiet
    case feedLoading
    case feedOffline
    /// The first page comes, and the one after it does not.
    case feedNoMore
    /// The same, but it takes long enough to scroll away meanwhile.
    case feedNoMoreLate
    /// The feed is there, and none of its runs is any more.
    case feedRunGone
    /// The first photo does not come. Each time the feed is read again there
    /// are three more runs on top, and photos come.
    case feedGrows
    /// The feed comes, the second read of it has no signal, and the next has.
    case feedDrops
    /// Twenty runs, and every second read of them has no signal.
    case feedLong
    /// Your conditions, which a runner who follows nobody opens on.
    case conditionsLoading
    case conditionsOffline
    case conditionsNoCity
    case conditionsNoWeather
    case conditionsTooFew
    case conditionsMatched
    case conditionsWidened
    case callLearning
    /// One verdict short, and then the first Call. The feed is `feedFull`'s.
    case callFirst
    /// Verdicts given, and none on a run with conditions.
    case callNoneCounted
    /// Everything a Call can have.
    case callConfident
    case callBorrowed
    case callNoForecast
    case callLoading
    case callOffline
    /// A Call, and then no signal for the next ask.
    case callThenOffline
    /// A Call, and then a next ask that never ends.
    case callThenLoading
    /// The closet can be read, but no piece in it can be opened.
    case pieceLoading
    case pieceOffline
    /// What comes of a pasted link. In every other scenario it is read at once.
    case linkReading
    case linkMissed
    case linkNoReads
    case linkRefused
    case linkOffline
    /// The session is over as soon as the link is read, and every time.
    case linkSessionOver
    /// The session is over when the piece is added, and Log in brings it back.
    case linkSessionEnds
    /// The terms changed before the piece is added. They are agreed to once the
    /// website has been open.
    case linkNewTerms
    /// The kit is on the run, and none of its photos goes up.
    case logPhotoOffline
    /// The same, after long enough to see it being sent.
    case logPhotoOfflineLate
    case logPhotoTooBig
    /// The same, and the terms have changed by the time the app is back. They are
    /// agreed to once the website has been open.
    case logPhotoNewTerms
    /// The piece is added, and its photo does not go up.
    case photoOffline
    case photoDayLimit
    /// The piece is added, and its photo is still on its way.
    case photoSending
    /// The session is over when the photo is sent, and Log in brings it back.
    case photoSessionEnds
    /// The jacket's photo is another one by the time it is removed.
    case photoReplaced

    var startsSignedIn: Bool {
      switch self {
      case .accountClosed, .signedOut, .signInOffline, .websiteOpensLate, .websiteStaysShut,
           .wrongPassword: false
      default: true
      }
    }

    var pieces: [ClosetPiece] {
      switch self {
      case .closetComesBack, .closetFull, .photoReplaced: Self.full
      case .closetEmpty: []
      case .closetUntested: Self.full.filter(\.isGeneric)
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

    static func jacket(photo: ClosetPiece.Photo?) -> ClosetPiece {
      ClosetPiece(
        id: "3", name: "Houdini Jacket", brand: "Patagonia", category: "top", type: "jacket",
        group: "outer", isRetired: false, isGeneric: false, isReading: true, worksAt: nil,
        record: .init(runs: 2, judged: 1, dialed: 1, warm: 0, cold: 0, metres: 12070),
        photo: photo
      )
    }

    private static let full = [
      ClosetPiece(
        id: "1", name: "Rover Half-zip", brand: "Janji", category: "top", type: "halfZip",
        group: "tops", isRetired: false, isGeneric: false, isReading: false,
        worksAt: WorksAt(lowC: 3.3, highC: 7.8),
        record: .init(runs: 9, judged: 9, dialed: 8, warm: 0, cold: 0, metres: 82076), photo: nil
      ),
      ClosetPiece(
        id: "2", name: "Tee", brand: nil, category: "top", type: nil, group: "tops",
        isRetired: false, isGeneric: true, isReading: false, worksAt: nil, record: nil, photo: nil
      ),
      jacket(photo: .init(version: "1", isChecking: true)),
      ClosetPiece(
        id: "4", name: "Pegasus 41", brand: "Nike", category: "shoes", type: "shoes",
        group: "shoes", isRetired: true, isGeneric: false, isReading: false, worksAt: nil,
        record: nil, photo: nil
      )
    ]
  }
#endif
