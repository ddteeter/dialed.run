import Testing
import TemplateLogic

struct TemplateTests {
  @Test(arguments: [(0, true), (1, false), (-2, true)])
  func isEvenReadsTheLowestBit(number: Int, even: Bool) {
    #expect(TemplateLogic.isEven(number) == even)
  }
}
