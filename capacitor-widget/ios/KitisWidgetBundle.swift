import WidgetKit
import SwiftUI

// ============================================================
// Точка входа расширения. Если в проекте уже есть @main —
// оставьте только один @main и объедините bundle'ы.
// ============================================================

@main
struct KitisWidgetBundle: WidgetBundle {
    var body: some Widget {
        KitisWidget()
    }
}
