@testable import DialedDesignCore
import Testing

struct ControlModelTests {
  private var control = ControlModel()

  @Test mutating func `a second press while one is on its way sends nothing`() {
    let first = control.begin()
    #expect(first)
    #expect(control.isSending)
    let second = control.begin()
    #expect(!second)
    #expect(control.isSending)
  }

  @Test mutating func `a failure stays until the next attempt`() {
    _ = control.begin()
    control.fail(because: "Your connection dropped.")
    #expect(!control.isSending)
    #expect(control.failure == ControlFailure(cause: "Your connection dropped.", canRetry: true))
    let again = control.begin()
    #expect(again)
    #expect(control.failure == nil)
  }

  @Test mutating func `two failures alike are counted apart`() {
    #expect(control.failures == 0)
    control.fail(because: "Our end failed.")
    control.fail(because: "Our end failed.")
    #expect(control.failures == 2)
  }

  @Test mutating func `a refusal offers no retry`() {
    control.fail(because: "You blocked this runner.", canRetry: false)
    #expect(control.failure?.canRetry == false)
  }

  @Test mutating func `a success leaves it ready, with nothing failed`() {
    _ = control.begin()
    control.finish()
    #expect(!control.isSending)
    #expect(control.failure == nil)
    #expect(control.failures == 0)
  }
}
