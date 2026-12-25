import DialedDomain
import Foundation
import Testing

/// Gives the same number each time, so an id's random part is known.
private struct Constant: RandomNumberGenerator {
  let value: UInt64

  mutating func next() -> UInt64 {
    value
  }
}

struct RunIDTests {
  @Test func `the first ten characters are the time, as the ULID spec's example has it`() {
    var zeros = Constant(value: 0)
    let id = RunID(at: Date(timeIntervalSince1970: 1_469_918_176.385), using: &zeros)
    #expect(id.text == "01ARYZ6S41" + String(repeating: "0", count: 16))
  }

  @Test func `the other sixteen are random, to the end of the alphabet`() {
    var ones = Constant(value: .max)
    let id = RunID(at: Date(timeIntervalSince1970: 0), using: &ones)
    #expect(id.text == String(repeating: "0", count: 10) + String(repeating: "Z", count: 16))
  }

  @Test func `two made at one time differ, and a later one sorts after`() {
    var generator = SystemRandomNumberGenerator()
    let first = RunID(at: noonish, using: &generator)
    #expect(first != RunID(at: noonish, using: &generator))
    #expect(first.text < RunID(at: noonish + 0.002, using: &generator).text)
  }

  @Test func `an id made here is one the API's text can be read as`() {
    var generator = SystemRandomNumberGenerator()
    let id = RunID(at: noonish, using: &generator)
    #expect(RunID(id.text) == id)
  }

  @Test(arguments: [
    "", "01ARYZ6S41000000000000000", "01ARYZ6S4100000000000000000",
    "01ARYZ6S41000000000000000U", "01aryz6s410000000000000000"
  ])
  func `text that is not one is refused`(text: String) {
    #expect(RunID(text) == nil)
  }
}
