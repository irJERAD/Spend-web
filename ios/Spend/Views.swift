import SwiftUI

private func money(_ a: Double) -> String { a.formatted(.currency(code: "USD")) }
private func color(_ r: String?) -> Color {
    switch r { case "regret": return .red; case "positive": return .green; case "investment": return .blue; default: return .gray }
}

struct SetupView: View {
    @EnvironmentObject var model: AppModel
    @State private var server = API.shared.server
    @State private var token = ""
    var body: some View {
        Form {
            Section("Your server") {
                TextField("https://your-site.netlify.app", text: $server).textInputAutocapitalization(.never).keyboardType(.URL).autocorrectionDisabled()
                SecureField("Access token (APP_TOKEN)", text: $token)
            }
            Button("Connect") {
                API.shared.server = server; API.shared.token = token
                model.configured = API.shared.configured
            }.disabled(server.isEmpty || token.isEmpty)
            if !model.message.isEmpty { Text(model.message).foregroundStyle(.red) }
        }
    }
}

struct MainView: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        TabView {
            RateView().tabItem { Label("Rate", systemImage: "checkmark.circle") }.badge(model.state?.needs ?? 0)
            ListView().tabItem { Label("Purchases", systemImage: "list.bullet") }
            SettingsView().tabItem { Label("Settings", systemImage: "gear") }
        }
    }
}

struct RateView: View {
    @EnvironmentObject var model: AppModel
    var target: Purchase? {
        if let f = model.focus, let p = model.state?.purchases.first(where: { $0.id == f }) { return p }
        return model.queue.first
    }
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let s = model.state { LearningCard(status: s.status, total: s.purchases.count) }
                if !model.message.isEmpty { Text(model.message).foregroundStyle(.red) }
                if let l = model.lastRated {
                    HStack { Text("Rated \(l.label).").foregroundStyle(.secondary); Spacer(); Button("Undo") { Task { await model.undo() } } }
                }
                if let p = target { PurchaseCard(p: p) }
                else { Text("Everything is rated. New purchases will notify you.").foregroundStyle(.secondary) }
                if model.focus == nil, model.queue.count > 1 { Text("\(model.queue.count - 1) more to go.").foregroundStyle(.secondary) }
            }.padding()
        }
        .refreshable { await model.refresh() }
    }
}

struct LearningCard: View {
    let status: Status; let total: Int
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack { Text("\(status.rated) rated").font(.title2.bold()); Spacer(); Text("of \(total)").foregroundStyle(.secondary) }
            ProgressView(value: min(1, Double(status.rated) / Double(max(1, status.minRated))))
            Text(status.ready
                 ? "Auto mode is on. It classifies what it is sure about and only asks about the rest."
                 : "Learning mode: every new purchase notifies you until you rate it. Auto mode starts at \(status.minRated) ratings and \(Int(status.minAccuracy * 100))% accuracy.")
                .font(.footnote).foregroundStyle(.secondary)
        }.padding().background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
    }
}

struct PurchaseCard: View {
    @EnvironmentObject var model: AppModel
    let p: Purchase
    var impulse: Bool { model.impulse[p.id] ?? p.rating?.impulse ?? p.suggestion?.impulse ?? false }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack { Text(p.merchant).font(.title3.bold()); Spacer(); Text(money(p.amount)).font(.title3.monospacedDigit().bold()) }
            Text([p.date, p.group, p.channel ?? "", (p.first_time ?? 0) == 1 ? "first time here" : "repeat merchant"].filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.footnote).foregroundStyle(.secondary)
            if p.flagged == 1 { Text("Looks impulsive").font(.caption.bold()).foregroundStyle(.orange) }
            if p.rating?.by == "auto" { Text("Auto-classified as \(Rank(rawValue: p.rating?.rank ?? "")?.label ?? ""). Confirm or change it.").font(.footnote) }
            if let s = p.suggestion, p.userRank == nil {
                Text("Best guess: \(Rank(rawValue: s.rank)?.label ?? s.rank) (\(Int(s.p * 100))%)").font(.footnote.bold()).foregroundStyle(color(s.rank))
            }
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
                ForEach(Rank.allCases, id: \.self) { r in
                    Button { Task { await model.rate(p, r) } } label: { Text(r.label).frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(.borderedProminent).tint(color(r.rawValue))
                }
            }
            Toggle("Impulse buy", isOn: Binding(get: { impulse }, set: { model.impulse[p.id] = $0 }))
            HStack {
                if model.focus != nil { Button("Back") { model.focus = nil } } else { Button("Skip") { model.skipped.insert(p.id) } }
            }
        }.padding().background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
    }
}

struct ListView: View {
    @EnvironmentObject var model: AppModel
    @State private var filter = 0
    var rows: [Purchase] {
        let all = model.state?.purchases ?? []
        switch filter {
        case 0: return all.filter { $0.needsRating }
        case 1: return all.filter { $0.rating?.by == "auto" }
        case 2: return all.filter { !$0.needsRating }
        default: return all
        }
    }
    var body: some View {
        NavigationStack {
            List {
                Picker("Filter", selection: $filter) { Text("Needs").tag(0); Text("Auto").tag(1); Text("Rated").tag(2); Text("All").tag(3) }.pickerStyle(.segmented)
                ForEach(rows.prefix(200)) { p in
                    VStack(alignment: .leading) {
                        HStack { Text(p.merchant).bold(); if let r = p.rating?.rank { Text(r.capitalized).font(.caption).foregroundStyle(color(r)) }; if p.rating?.impulse == true { Text("impulse").font(.caption).foregroundStyle(.orange) }; Spacer(); Text(money(p.amount)).monospacedDigit() }
                        Text("\(p.date) · \(p.group)").font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }.navigationTitle("Purchases")
        }
    }
}

struct SettingsView: View {
    @EnvironmentObject var model: AppModel
    @State private var note = ""
    var body: some View {
        NavigationStack {
            Form {
                Section("Notifications") {
                    Button("Turn on notifications") { AppDelegate.requestPush() }
                    Button("Send a test") { Task { do { _ = try await API.shared.call("POST", "/api/test-push", [:]); note = "Test sent." } catch { note = error.localizedDescription } } }
                    if !note.isEmpty { Text(note).font(.footnote) }
                }
                if let s = model.state?.settings {
                    Section("When the app takes over") {
                        Stepper("Ratings needed: \(Int(s.minRated))", value: bind(\.minRated, s.minRated), in: 10...500, step: 10)
                        Stepper("Accuracy needed: \(Int(s.minAccuracy * 100))%", value: bind(\.minAccuracy, s.minAccuracy), in: 0.5...0.99, step: 0.05)
                        Stepper("Confidence to skip asking: \(Int(s.confidence * 100))%", value: bind(\.confidence, s.confidence), in: 0.5...0.99, step: 0.05)
                    }
                    Section("Reminders") {
                        Stepper("Every \(Int(s.reminderHours)) h", value: bind(\.reminderHours, s.reminderHours), in: 1...24)
                        Stepper("Up to \(Int(s.maxReminders)) reminders", value: bind(\.maxReminders, s.maxReminders), in: 0...20)
                    }
                }
                Section { Button("Sign out", role: .destructive) { API.shared.token = ""; model.configured = false; model.state = nil } }
            }.navigationTitle("Settings")
        }
    }
    private func bind(_ kp: KeyPath<Settings, Double>, _ cur: Double) -> Binding<Double> {
        let key = [\Settings.minRated: "minRated", \Settings.minAccuracy: "minAccuracy", \Settings.confidence: "confidence", \Settings.reminderHours: "reminderHours", \Settings.maxReminders: "maxReminders"][kp]!
        return Binding(get: { cur }, set: { v in Task { _ = try? await API.shared.call("PUT", "/api/settings", [key: v]); await model.refresh() } })
    }
}
