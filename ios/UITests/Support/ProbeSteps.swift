import Foundation

/// One step of a probe (`ios/scripts/probe`, TEST-12), read from an object
/// with one of these keys: `{"stub": "<scenario>"}`, `{"seed":
/// "<scenario>"}`, `{"wait": "<ScreenID>"}`, `{"tap": "<id>"}`, `{"type":
/// "<id>", "text": "…"}`, `{"scroll": "down"}` or `{"check": "<state>"}`.
enum ProbeStep: Decodable, Equatable {
  case stub(String)
  case seed(String)
  case wait(String)
  case tap(String)
  case type(id: String, text: String)
  case scroll(Direction)
  case check(String)

  enum Direction: String, Decodable {
    case upward = "up"
    case downward = "down"
  }

  private enum CodingKeys: String, CodingKey {
    case stub, seed, wait, tap, type, text, scroll, check
  }

  init(from decoder: any Decoder) throws {
    let fields = try decoder.container(keyedBy: CodingKeys.self)
    if let scenario = try fields.decodeIfPresent(String.self, forKey: .stub) {
      self = .stub(scenario)
    } else if let scenario = try fields.decodeIfPresent(String.self, forKey: .seed) {
      self = .seed(scenario)
    } else if let screen = try fields.decodeIfPresent(String.self, forKey: .wait) {
      self = .wait(screen)
    } else if let id = try fields.decodeIfPresent(String.self, forKey: .tap) {
      self = .tap(id)
    } else if let id = try fields.decodeIfPresent(String.self, forKey: .type) {
      self = try .type(id: id, text: fields.decode(String.self, forKey: .text))
    } else if let direction = try fields.decodeIfPresent(Direction.self, forKey: .scroll) {
      self = .scroll(direction)
    } else {
      self = try .check(fields.decode(String.self, forKey: .check))
    }
  }

  static func read(from path: String) throws -> [ProbeStep] {
    try JSONDecoder().decode([ProbeStep].self, from: Data(contentsOf: URL(filePath: path)))
  }
}
