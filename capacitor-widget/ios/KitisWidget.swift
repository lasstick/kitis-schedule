import WidgetKit
import SwiftUI

// ============================================================
// Виджет «Расписание КИТИС».
// Показывает ближайшие пары на сегодня.
// ============================================================

struct KitisEntry: TimelineEntry {
    let date: Date
    let data: KitisWidgetData
}

struct KitisProvider: TimelineProvider {
    func placeholder(in context: Context) -> KitisEntry {
        KitisEntry(date: Date(), data: sampleData)
    }

    func getSnapshot(in context: Context, completion: @escaping (KitisEntry) -> Void) {
        completion(KitisEntry(date: Date(), data: KitisWidgetStore.read()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<KitisEntry>) -> Void) {
        let now = Date()
        let data = KitisWidgetStore.read()
        let next = Calendar.current.date(byAdding: .minute, value: 30, to: now) ?? now.addingTimeInterval(1800)
        let entry = KitisEntry(date: now, data: data)
        completion(Timeline(entries: [entry], policy: .after(next)))
    }

    private var sampleData: KitisWidgetData {
        KitisWidgetData(
            groupName: "С25-1",
            updatedAt: Date(),
            lessons: [
                KitisLesson(id: "1", date: todayIso(), startTime: "09:10", endTime: "10:30",
                            subject: "История архитектуры", room: "208м", teacher: "Леонова А.Е."),
                KitisLesson(id: "2", date: todayIso(), startTime: "10:40", endTime: "12:00",
                            subject: "Основы предпринимательской деятельности", room: "202м", teacher: "Кислова Н.В."),
            ]
        )
    }

    private func todayIso() -> String {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: Date())
    }
}

struct KitisWidgetView: View {
    let entry: KitisEntry

    private var todayLessons: [KitisLesson] {
        entry.data.lessons(on: entry.date)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text(entry.data.groupName)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                Text(entry.date, format: .dateTime.weekday(.abbreviated).day())
                    .font(.caption2)
                    .foregroundStyle(.tertiary)
            }

            if todayLessons.isEmpty {
                Spacer(minLength: 0)
                Text("Пар нет")
                    .font(.headline)
                Text("Можно отдохнуть")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Spacer(minLength: 0)
            } else {
                ForEach(todayLessons.prefix(3)) { lesson in
                    HStack(alignment: .top, spacing: 8) {
                        Text(lesson.startTime)
                            .font(.system(.caption, design: .monospaced).weight(.bold))
                            .frame(width: 38, alignment: .leading)

                        VStack(alignment: .leading, spacing: 1) {
                            Text(lesson.subject)
                                .font(.caption.weight(.semibold))
                                .lineLimit(2)
                            if let room = lesson.room, !room.isEmpty {
                                Text(room)
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        Spacer(minLength: 0)
                    }
                }

                if todayLessons.count > 3 {
                    Text("+\(todayLessons.count - 3) ещё")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
        }
        .padding(12)
        .widgetContainerBackground()
    }
}

private extension View {
    @ViewBuilder
    func widgetContainerBackground() -> some View {
        if #available(iOSApplicationExtension 17.0, *) {
            self.containerBackground(.background, for: .widget)
        } else {
            self.background(Color(.systemBackground))
        }
    }
}

struct KitisWidget: Widget {
    let kind = "KitisWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: KitisProvider()) { entry in
            KitisWidgetView(entry: entry)
        }
        .configurationDisplayName("Расписание")
        .description("Ближайшие пары на сегодня")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}
