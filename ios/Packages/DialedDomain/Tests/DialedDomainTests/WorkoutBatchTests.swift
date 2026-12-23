import DialedDomain
import Foundation
import Testing

struct WorkoutBatchTests {
  @Test func `a batch is its workouts and where to read from next`() {
    let next = WorkoutAnchor.after(Data([1]))
    let batch = WorkoutBatch(records: [.run()], next: next)
    #expect(batch.records == [.run()])
    #expect(batch.next == next)
    #expect(batch != WorkoutBatch(records: [.run()], next: .startingNow))
  }
}
