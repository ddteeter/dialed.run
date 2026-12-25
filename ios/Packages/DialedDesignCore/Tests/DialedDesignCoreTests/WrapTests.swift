import DialedDesignCore
import Testing

struct WrapTests {
  @Test func `items share a row until the next would not fit`() {
    #expect(Wrap.rows(of: [40, 40, 40], in: 100, gap: 8) == [0 ..< 2, 2 ..< 3])
  }

  @Test func `a row filled to its edge still holds`() {
    #expect(Wrap.rows(of: [46, 46], in: 100, gap: 8) == [0 ..< 2])
    #expect(Wrap.rows(of: [46, 47], in: 100, gap: 8) == [0 ..< 1, 1 ..< 2])
  }

  @Test func `an item too wide has a row to itself`() {
    #expect(Wrap.rows(of: [20, 200, 20], in: 100, gap: 8) == [0 ..< 1, 1 ..< 2, 2 ..< 3])
    #expect(Wrap.rows(of: [200], in: 100, gap: 8) == [0 ..< 1])
  }

  @Test func `no items make no rows`() {
    #expect(Wrap.rows(of: [], in: 100, gap: 8).isEmpty)
  }
}
