import Foundation

/// The parts of a line that differ from one run to the next, replaced: an id
/// by `:id`, a day or an age by `:when`, any other number by `:n`. The web's
/// is `e2e/support/a11y-transcript.ts`.
func normalised(_ line: String) -> String {
  let day = "(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|Mon|Tue|Wed|Thu|Fri|Sat|Sun"
  let month = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*"
  let rules = [
    ("[0-9A-HJKMNP-TV-Z]{26}", ":id"),
    ("[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}", ":id"),
    ("\\b[0-9]+ ?(?:[mhd]|minutes?|hours?|days?) ago\\b", ":when"),
    ("\\b(?:Today|Yesterday)\\b", ":when"),
    ("\\b(?:(?:\(day)),? )?(?:\(month) [0-9]{1,2}|[0-9]{1,2} \(month))(?:,? [0-9]{4})?\\b", ":when"),
    ("\\b(?:\(day))\\b", ":when"),
    ("\\b[0-9]{1,2}:[0-9]{2}\\s?(?:AM|PM)\\b", ":when"),
    ("[0-9]+", ":n")
  ]
  return rules.reduce(line) { text, rule in
    text.replacingOccurrences(of: rule.0, with: rule.1, options: .regularExpression)
  }
}
