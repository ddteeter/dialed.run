@testable import DialedDesignCore
import Testing

struct PhotoZoomTests {
  @Test(arguments: [true, false], [true, false])
  func `a photo larger than it was drawn counts at once`(before: Bool, isPinching: Bool) {
    #expect(PhotoZoom.counts(at: 1.01, over: 1, before: before, isPinching: isPinching))
  }

  @Test(arguments: [1, 0.4])
  func `one that shrank back counts until the fingers lift`(scale: Double) {
    #expect(PhotoZoom.counts(at: scale, over: 1, before: true, isPinching: true))
    #expect(!PhotoZoom.counts(at: scale, over: 1, before: true, isPinching: false))
  }

  @Test(arguments: [true, false])
  func `one that was never larger does not count`(isPinching: Bool) {
    #expect(!PhotoZoom.counts(at: 0.4, over: 1, before: false, isPinching: isPinching))
  }
}
