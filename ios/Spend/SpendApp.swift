import SwiftUI

@main
struct SpendApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var delegate
    @StateObject private var model = AppModel.shared
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            Group {
                if model.configured { MainView() } else { SetupView() }
            }
            .environmentObject(model)
            .task { if model.configured { AppDelegate.requestPush(); await model.refresh() } }
            .onChange(of: phase) { if $0 == .active { Task { await model.refresh() } } }
        }
    }
}
