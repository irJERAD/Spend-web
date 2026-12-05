import Foundation

enum Rank: String, CaseIterable, Codable {
    case regret, neutral, positive, investment
    var label: String { self == .positive ? "Good" : rawValue.capitalized }
}

struct Rating: Codable { var rank: String?; var impulse: Bool?; var by: String? }
struct Suggestion: Codable { var rank: String; var p: Double; var impulse: Bool; var ip: Double? }

struct Purchase: Codable, Identifiable {
    var id: String; var date: String; var merchant: String; var group: String
    var amount: Double; var channel: String?; var dow: String?
    var first_time: Int?; var flagged: Int?
    var rating: Rating?; var suggestion: Suggestion?; var asked: Bool?
    var userRank: Rank? { rating?.by == "user" ? rating?.rank.flatMap(Rank.init) : nil }
    var needsRating: Bool { userRank == nil }
}

struct Status: Codable { var rated: Int; var accuracy: Double?; var minRated: Int; var minAccuracy: Double; var ready: Bool }
struct Settings: Codable { var minRated: Double; var minAccuracy: Double; var confidence: Double; var reminderHours: Double; var maxReminders: Double }
struct AppState: Codable { var purchases: [Purchase]; var status: Status; var needs: Int; var settings: Settings }
