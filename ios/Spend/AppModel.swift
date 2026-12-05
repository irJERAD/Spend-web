import SwiftUI
import UserNotifications

@MainActor
final class AppModel: ObservableObject {
    static let shared = AppModel()
    @Published var state: AppState?
    @Published var message = ""
    @Published var configured = API.shared.configured
    @Published var skipped = Set<String>()
    @Published var impulse: [String: Bool] = [:]
    @Published var focus: String?
    @Published var lastRated: (id: String, label: String, prevRank: String, prevImpulse: Bool)?

    func refresh() async {
        guard API.shared.configured else { return }
        do { state = try await API.shared.state(); message = "" } catch { message = error.localizedDescription }
        try? await UNUserNotificationCenter.current().setBadgeCount(state?.needs ?? 0)
    }

    func rate(_ p: Purchase, _ rank: Rank) async {
        let imp = impulse[p.id] ?? p.rating?.impulse ?? p.suggestion?.impulse ?? false
        lastRated = (p.id, p.merchant, p.rating?.rank ?? "", p.rating?.impulse ?? false)
        do { try await API.shared.rate(p.id, rank: rank.rawValue, impulse: imp); impulse[p.id] = nil; focus = nil; clearDelivered(p.id) } catch { message = error.localizedDescription }
        await refresh()
    }
    func undo() async {
        guard let l = lastRated else { return }
        try? await API.shared.rate(l.id, rank: l.prevRank, impulse: l.prevImpulse); lastRated = nil; await refresh()
    }
    func clearDelivered(_ id: String) {
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ["txn-" + id])
    }

    /// Unrated purchases first: ones you were notified about, then those the model is least sure of / biggest.
    var queue: [Purchase] {
        guard let s = state else { return [] }
        return s.purchases.filter { $0.needsRating }.sorted { score($0) > score($1) }
    }
    private func score(_ p: Purchase) -> Double {
        var v = 0.0
        if skipped.contains(p.id) { v -= 1000 }
        if p.asked == true && p.rating == nil { v += 500 } else if p.rating != nil { v -= 200 }
        if let s = p.suggestion { v += (1 - s.p) * 4 } else { v += log(p.amount + 1) }
        return v + log(p.amount + 1) * 0.4
    }
}
