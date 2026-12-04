import Foundation
import Capacitor
import WidgetKit

// ============================================================
// Capacitor-плагин: KitisWidget.save({ groupName, lessons })
// Кладёт данные в App Group и просит WidgetKit обновить виджет.
// Добавлять только в target приложения, не виджета.
// ============================================================

@objc(KitisWidgetPlugin)
public class KitisWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KitisWidgetPlugin"
    public let jsName = "KitisWidget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lastUpdated", returnType: CAPPluginReturnPromise),
    ]

    @objc func save(_ call: CAPPluginCall) {
        guard let groupName = call.getString("groupName") else {
            call.reject("groupName is required")
            return
        }

        let rawLessons = call.getArray("lessons") as? [[String: Any]] ?? []
        let lessons: [KitisLesson] = rawLessons.compactMap { item in
            guard
                let id = item["id"] as? String,
                let date = item["date"] as? String,
                let startTime = item["startTime"] as? String,
                let endTime = item["endTime"] as? String,
                let subject = item["subject"] as? String
            else {
                return nil
            }

            return KitisLesson(
                id: id,
                date: date,
                startTime: startTime,
                endTime: endTime,
                subject: subject,
                room: item["room"] as? String,
                teacher: item["teacher"] as? String
            )
        }

        let payload = KitisWidgetData(
            groupName: groupName,
            updatedAt: Date(),
            lessons: lessons
        )

        KitisWidgetStore.write(payload)
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve(["saved": lessons.count])
    }

    @objc func clear(_ call: CAPPluginCall) {
        KitisWidgetStore.write(.empty)
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }

    @objc func lastUpdated(_ call: CAPPluginCall) {
        let data = KitisWidgetStore.read()
        call.resolve([
            "groupName": data.groupName,
            "count": data.lessons.count,
            "updatedAt": data.updatedAt?.ISO8601Format() ?? "",
        ])
    }
}
