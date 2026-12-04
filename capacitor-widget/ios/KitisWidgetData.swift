import Foundation

// ============================================================
// Общая модель данных для приложения и виджета.
// Добавьте этот файл в оба target:
//   • App
//   • KitisWidgetExtension
// ============================================================

let kitisAppGroupID = "group.ru.kitis.schedule"
let kitisWidgetDataKey = "kitis.widgetData"

struct KitisLesson: Codable, Identifiable, Hashable {
    let id: String
    let date: String        // YYYY-MM-DD
    let startTime: String   // HH:MM
    let endTime: String     // HH:MM
    let subject: String
    let room: String?
    let teacher: String?
}

struct KitisWidgetData: Codable, Hashable {
    let groupName: String
    let updatedAt: Date?
    let lessons: [KitisLesson]

    static let empty = KitisWidgetData(groupName: "Группа не выбрана", updatedAt: nil, lessons: [])

    /// Пары на конкретную дату, отсортированные по времени.
    func lessons(on date: Date) -> [KitisLesson] {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        let iso = formatter.string(from: date)
        return lessons
            .filter { $0.date == iso }
            .sorted { $0.startTime < $1.startTime }
    }
}

enum KitisWidgetStore {
    static func read() -> KitisWidgetData {
        guard
            let defaults = UserDefaults(suiteName: kitisAppGroupID),
            let data = defaults.data(forKey: kitisWidgetDataKey),
            let decoded = try? JSONDecoder().decode(KitisWidgetData.self, from: data)
        else {
            return .empty
        }
        return decoded
    }

    static func write(_ value: KitisWidgetData) {
        guard let defaults = UserDefaults(suiteName: kitisAppGroupID) else { return }
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        guard let data = try? encoder.encode(value) else { return }
        defaults.set(data, forKey: kitisWidgetDataKey)
    }

    static func decoder() -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return decoder
    }
}
