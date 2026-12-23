import DialedDomain
import Foundation
import Testing

struct RunDayTests {
  private let web: DaysFile

  init() throws {
    web = try Golden("days").file
  }

  @Test func `a day and a time are the web's in every zone`() {
    for row in web.dayLabel {
      #expect(day(row).label == row.out)
    }
    for row in web.proseDayLabel {
      #expect(day(row).prose == row.out)
    }
    for row in web.clockLabel {
      #expect(day(row).clock == row.out)
    }
  }

  @Test func `a run is read in its own zone, then its runner's, then UTC`() {
    for row in web.runZoneOf {
      let day = RunDay(startedAt: .now, observedZone: row.observed, runnerZone: row.runner)
      #expect(day.zone.identifier == row.out ?? TimeZone.gmt.identifier)
    }
    for row in web.runDayOf {
      let start = Date(timeIntervalSince1970: row.epochSeconds)
      let day = RunDay(startedAt: start, observedZone: row.observed, runnerZone: row.runner)
      #expect(day.label == row.out)
    }
  }

  @Test func `every month and weekday has its own name`() {
    // The vectors reach four months; these are the 1st of each in 2025.
    let days = (1 ... 12).compactMap { month in
      let first = DateComponents(
        calendar: Calendar(identifier: .gregorian), timeZone: .gmt,
        year: 2025, month: month, day: 1
      )
      return first.date.map { RunDay(startedAt: $0, observedZone: nil, runnerZone: nil).label }
    }
    #expect(days == [
      "Wed Jan 1", "Sat Feb 1", "Sat Mar 1", "Tue Apr 1", "Thu May 1", "Sun Jun 1",
      "Tue Jul 1", "Fri Aug 1", "Mon Sep 1", "Wed Oct 1", "Sat Nov 1", "Mon Dec 1"
    ])
  }

  private func day(_ row: DaysFile.Label) -> RunDay {
    RunDay(
      startedAt: Date(timeIntervalSince1970: row.epochSeconds),
      observedZone: row.timeZone, runnerZone: nil
    )
  }
}
