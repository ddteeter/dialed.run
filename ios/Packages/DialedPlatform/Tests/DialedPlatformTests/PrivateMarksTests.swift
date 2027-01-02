import DialedPlatform
import Testing

struct PrivateMarksTests {
  @Test func `nothing is marked until one starts`() {
    #expect(PrivateMarks().value == nil)
  }

  @Test(arguments: [(PrivatePath.health, "health"), (.photos, "photos")])
  func `the running path is the mark, until it ends`(path: PrivatePath, value: String) {
    var marks = PrivateMarks()
    marks.enter(path)
    #expect(marks.value == value)
    marks.leave(path)
    #expect(marks.value == nil)
  }

  @Test func `paths started twice are marked until both end`() {
    var marks = PrivateMarks()
    marks.enter(.photos)
    marks.enter(.photos)
    marks.leave(.photos)
    #expect(marks.value == "photos")
    marks.leave(.photos)
    #expect(marks.value == nil)
  }

  @Test func `one path ending leaves the other marked`() {
    var marks = PrivateMarks()
    marks.enter(.health)
    marks.enter(.photos)
    marks.leave(.health)
    #expect(marks.value == "photos")
  }

  @Test func `leaving before starting changes nothing`() {
    var marks = PrivateMarks()
    marks.leave(.health)
    marks.enter(.health)
    #expect(marks.value == "health")
  }
}
