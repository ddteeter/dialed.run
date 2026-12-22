import DialedDomain
import Testing

struct PhotoPlaceTests {
  @Test func `a place is drawn short and said in words`() {
    let place = PhotoPlace(1, of: 3)
    #expect(place.words == "Photo 2 of 3")
    #expect(place.failed == "Photo 2 of 3 didn't load")
    #expect(place.counter == Forms(shown: "2 / 3", said: "Photo 2 of 3"))
  }

  @Test func `only a photo with others is counted`() {
    #expect(PhotoPlace(0, of: 1).counter == nil)
    #expect(PhotoPlace(0, of: 2).counter?.shown == "1 / 2")
  }
}
