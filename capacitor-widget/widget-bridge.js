// ============================================================
// JS-мост для Capacitor-виджета.
//
// Использование в app.js:
//   await KitisWidgetBridge.sync(state.selectedGroupName, state.lessons);
//
// В обычном браузере ничего не делает.
// ============================================================

(() => {
  "use strict";

  function getPlugin() {
    return window.Capacitor?.Plugins?.KitisWidget ?? null;
  }

  async function sync(groupName, lessons) {
    const plugin = getPlugin();
    if (!plugin || !groupName) return false;

    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

    const payload = (lessons || [])
      .filter((lesson) => lesson.date >= iso)
      .slice(0, 30)
      .map((lesson) => ({
        id: String(lesson.id),
        date: String(lesson.date),
        startTime: String(lesson.start_time).slice(0, 5),
        endTime: String(lesson.end_time).slice(0, 5),
        subject: String(lesson.subject || "Без названия"),
        room: String(lesson.room || ""),
        teacher: String(lesson.teacher || ""),
      }));

    try {
      await plugin.save({ groupName, lessons: payload });
      return true;
    } catch (error) {
      console.warn("KitisWidget.save:", error);
      return false;
    }
  }

  async function clear() {
    const plugin = getPlugin();
    if (!plugin) return false;
    try {
      await plugin.clear();
      return true;
    } catch {
      return false;
    }
  }

  window.KitisWidgetBridge = { sync, clear };
})();
