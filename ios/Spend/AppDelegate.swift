import UIKit
import UserNotifications

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions o: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let c = UNUserNotificationCenter.current(); c.delegate = self
        let acts = [("regret", "Regret"), ("neutral", "Neutral"), ("positive", "Good"), ("investment", "Investment"), ("impulse", "Impulse buy")]
            .map { UNNotificationAction(identifier: $0.0, title: $0.1, options: []) }
        c.setNotificationCategories([UNNotificationCategory(identifier: "CLASSIFY", actions: acts, intentIdentifiers: [], options: [])])
        return true
    }

    static func requestPush() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { ok, _ in
            if ok { DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() } }
        }
    }

    func application(_ a: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken t: Data) {
        let hex = t.map { String(format: "%02x", $0) }.joined()
        Task { try? await API.shared.call("POST", "/api/subscribe/ios", ["token": hex]) }
    }
    func application(_ a: UIApplication, didFailToRegisterForRemoteNotificationsWithError e: Error) { print("APNs registration failed:", e) }

    // Silent push from the server after you rate elsewhere: remove the banner and fix the badge.
    func application(_ a: UIApplication, didReceiveRemoteNotification info: [AnyHashable: Any],
                     fetchCompletionHandler done: @escaping (UIBackgroundFetchResult) -> Void) {
        let clear = info["clear"] as? String
        Task { @MainActor in
            if let id = clear { AppModel.shared.clearDelivered(id) }
            await AppModel.shared.refresh()
            done(.newData)
        }
    }

    func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification,
                                withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([.banner, .sound, .badge])
    }

    // Tapping an action button on the lock screen rates the purchase without opening the app.
    func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse,
                                withCompletionHandler done: @escaping () -> Void) {
        let id = r.notification.request.content.userInfo["id"] as? String
        let act = r.actionIdentifier
        let reqId = r.notification.request.identifier
        guard let id else { done(); return }
        Task { @MainActor in
            defer { done() }
            if act == UNNotificationDefaultActionIdentifier { AppModel.shared.focus = id; return }
            if Rank(rawValue: act) != nil {
                try? await API.shared.rate(id, rank: act, impulse: nil)
            } else if act == "impulse" {
                try? await API.shared.rate(id, rank: nil, impulse: true)   // impulse is separate; the notification stays until it has a rank
                return
            }
            UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [reqId])
            await AppModel.shared.refresh()
        }
    }
}
