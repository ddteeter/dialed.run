@testable import DialedDesignCore
import Testing

/// Each move as a runner sees it, with Reduce Motion off and on (DES-09).
struct MotionTests {
  @Test func `each move has the time and curve its surfaces have`() {
    #expect(Move.all == [
      Move(seconds: 0.09, curve: .snap), Move(seconds: 0.14, curve: .snap),
      Move(seconds: 0.14, curve: .exit), Move(seconds: 0.22, curve: .snap),
      Move(seconds: 0.22, curve: .exit), Move(seconds: 0.32, curve: .align)
    ])
  }

  @Test(arguments: Move.all)
  func `a move travels as asked, and never takes longer than the contract allows`(move: Move) {
    let plan = MotionPlan(move, travel: 24, isReduced: false)
    #expect(plan.seconds == move.seconds)
    #expect(plan.seconds <= 0.4)
    #expect(plan.curve == move.curve)
    #expect(plan.travel == 24)
    #expect(!plan.isFade)
  }

  @Test(arguments: Move.all)
  func `with Reduce Motion on it is a fade of 90 milliseconds, in place`(move: Move) {
    let plan = MotionPlan(move, travel: 24, isReduced: true)
    #expect(plan.seconds == 0.09)
    #expect(plan.curve == .snap)
    #expect(plan.travel == 0)
    #expect(plan.isFade)
  }

  @Test func `the reveal's rows come in turn, the last ones together`() {
    let delays = (0 ... 6).map { MotionStagger.delay(ofRow: $0, isReduced: false) }
    #expect(delays == [0, 0.03, 0.06, 0.09, 0.09, 0.09, 0.09])
    #expect(MotionStagger.delay(ofRow: 3, isReduced: true) == 0)
  }
}
