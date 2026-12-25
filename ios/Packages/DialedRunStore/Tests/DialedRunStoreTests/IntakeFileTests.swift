import DialedDomain
import DialedRunStore
import Foundation
import Testing

final class IntakeFileTests {
  private let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)

  private var url: URL {
    folder.appending(path: "intake")
  }

  private var owner: RunOwnerFile {
    RunOwnerFile(folder.appending(path: "owner"))
  }

  private var file: IntakeFile {
    IntakeFile(url, owner: owner)
  }

  init() async throws {
    try await signIn(folder)
  }

  deinit {
    try? FileManager.default.removeItem(at: folder)
  }

  /// A run in each setting: one past the day's limit, one with a kit, and one
  /// logged already.
  private func full() throws -> HealthIntake {
    // A third of a second: a date cut to whole seconds would not come back.
    let end = noonish - 1.0 / 3
    let place = try #require(StartPoint(latitude: 41.88, longitude: -87.63))
    let settings: [WorkoutSetting] = [.indoors, .outdoors, .unknown, .unknown]
    let records = settings.enumerated().map { index, setting in
      let end = end - Double(index) * 7200
      return WorkoutRecord(
        id: UUID(), kind: .running, start: end - 3600, end: end,
        distance: index == 0 ? nil : Distance(metres: 8046.7), setting: setting,
        effort: index == 0 ? nil : 6, startPoint: index == 1 ? place : nil
      )
    }
    var generator = SystemRandomNumberGenerator()
    var intake = HealthIntake()
    _ = intake.take(
      WorkoutBatch(records: records, next: .after(Data([7]))), now: noonish, known: []
    ) { RunID(at: noonish, using: &generator) }
    intake.pastLimit(records[1].id)
    intake.attachedKit(to: records[2].id)
    intake.logged(records[3].id)
    return intake
  }

  @Test func `nothing kept is a new intake`() async throws {
    #expect(try await file.load() == HealthIntake())
  }

  @Test func `what was kept comes back equal`() async throws {
    let intake = try full()
    #expect(intake.ready(at: noonish).count == 3)
    try await file.save(intake)
    #expect(try await file.load() == intake)
    // As it is before the first look.
    try await file.save(HealthIntake())
    #expect(try await file.load() == HealthIntake())
    try await file.forget()
    #expect(try await file.load() == HealthIntake())
    #expect(!FileManager.default.fileExists(atPath: url.path))
  }

  @Test func `it is left out of backups`() async throws {
    try await file.save(HealthIntake())
    #expect(try url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
  }

  @Test func `a file from a build this one cannot read is none`() async throws {
    try await file.save(full())
    try Data("{}".utf8).write(to: url)
    #expect(try await file.load() == HealthIntake())
  }

  @Test func `a run with no id to send it under is left out, and the rest stay`() async throws {
    let intake = try full()
    try await file.save(intake)
    let first = try #require(intake.ready(at: noonish).first)
    let text = try String(contentsOf: url, encoding: .utf8)
    try Data(text.replacing(first.runID.text, with: "?").utf8).write(to: url)
    let ready = try await file.load().ready(at: noonish)
    #expect(ready == Array(intake.ready(at: noonish).dropFirst()))
  }

  @Test func `a file that may not be read now is not taken for none`() async throws {
    try await file.save(full())
    try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: url.path)
    await #expect(throws: CocoaError.self) { try await file.load() }
  }
}
