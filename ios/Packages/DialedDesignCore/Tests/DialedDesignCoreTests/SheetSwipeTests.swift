import DialedDesignCore
import Testing

/// Which drags down a sheet mean to close it (design 408).
struct SheetSwipeTests {
  @Test func `a slow drag closes once it passes half the sheet`() {
    #expect(!SheetSwipe(travel: 80, speed: 0, sink: 9).closes(height: 160))
    #expect(SheetSwipe(travel: 81, speed: 0, sink: 9).closes(height: 160))
  }

  @Test func `a flick closes by where it was heading`() {
    #expect(!SheetSwipe(travel: 40, speed: 160, sink: 9).closes(height: 160))
    #expect(SheetSwipe(travel: 40, speed: 164, sink: 9).closes(height: 160))
  }

  @Test func `a drag that turned back does not close`() {
    #expect(!SheetSwipe(travel: 100, speed: -400, sink: 9).closes(height: 160))
  }

  @Test func `a drag that scrolled what the sheet holds does not close`() {
    #expect(!SheetSwipe(travel: 300, speed: 900, sink: 0).closes(height: 160))
    #expect(SheetSwipe(travel: 300, speed: 900, sink: 1).closes(height: 160))
  }
}
