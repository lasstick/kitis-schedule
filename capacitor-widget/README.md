# Phase 2 — Capacitor + iOS Widget

Здесь лежит **скелет** нативного виджета WidgetKit для будущей версии приложения в
App Store. PWA уже работает без этого. Папка нужна, когда вы решите завернуть сайт в
Capacitor и добавить виджет на домашний экран iOS.

> Требуется Mac с Xcode 15+, Apple Developer Account (для установки на своё
> устройство бесплатного аккаунта достаточно, для TestFlight — платный).

---

## 1. Как это устроено

```text
PWA / Capacitor WebView
        │  JS → KitisWidget.save({ groupName, lessons })
        ▼
KitisWidgetPlugin.swift
        │  JSON → UserDefaults(suiteName: "group.ru.kitis.schedule")
        ▼
App Group  ──────────────►  Widget Extension (KitisWidget.swift)
                                   │
                                   ▼
                            WidgetKit timeline
```

Виджет **не ходит в Supabase и не хранит секреты**. Он читает уже загруженное
расписание из общего хранилища App Group. Обновление данных — задача приложения.

---

## 2. Добавить Capacitor

В корне проекта (рядом с `index.html`):

```bash
npm init -y
npm install @capacitor/core @capacitor/cli @capacitor/ios
npx cap init "Расписание КИТИС" ru.kitis.schedule --web-dir=.
npx cap add ios
```

`capacitor.config.ts`:

```ts
import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "ru.kitis.schedule",
  appName: "Расписание КИТИС",
  webDir: ".",
  server: {
    // На время разработки можно грузить GitHub Pages:
    // url: "https://ВАШ_ЛОГИН.github.io/kitis-schedule/",
    // cleartext: false,
  },
  ios: {
    contentInset: "always",
  },
};

export default config;
```

```bash
npx cap sync ios
npx cap open ios
```

---

## 3. App Group

1. Xcode → выберите target приложения → **Signing & Capabilities**.
2. **+ Capability → App Groups**.
3. Добавьте `group.ru.kitis.schedule`.
4. Повторите для target виджета (Widget Extension).
5. Убедитесь, что у обоих targets одинаковый Team и App Group.

Идентификатор можно поменять, но тогда поменяйте его в трёх местах:

- `KitisWidgetData.swift` → `appGroupID`;
- `KitisWidgetPlugin.swift` → `appGroupID`;
- настройки App Group в Xcode.

---

## 4. Добавить Widget Extension

1. Xcode → **File → New → Target… → Widget Extension**.
2. Название: `KitisWidget`.
3. Снимите галочки **Include Configuration Intent** и **Include Live Activity**
   (для простого виджета не нужны).
4. Xcode создаст `KitisWidget.swift` и `KitisWidgetBundle.swift` — замените их
   файлами из `ios/`.
5. Добавьте `ios/KitisWidgetData.swift` в **оба** target:
   - приложение (чтобы плагин писал данные);
   - виджет (чтобы читал).
6. Добавьте `ios/KitisWidgetPlugin.swift` только в target приложения.

---

## 5. Зарегистрировать плагин

В `ios/App/App/AppDelegate.swift` (Capacitor 5/6):

```swift
import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    // Регистрация кастомного плагина
    if let bridge = (window?.rootViewController as? CAPBridgeViewController)?.bridge {
      bridge.registerPluginInstance(KitisWidgetPlugin())
    }
    return true
  }
}
```

Если у вас другая версия Capacitor, используйте `CAPBridgedPlugin` или
`bridge.registerPluginType(KitisWidgetPlugin.self)` — синтаксис зависит от версии.

---

## 6. Передавать данные из JS

Добавьте в `app.js` после загрузки недели:

```js
async function syncWidget(lessons) {
  const plugin = window.Capacitor?.Plugins?.KitisWidget;
  if (!plugin) return; // обычный браузер — виджета нет

  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  await plugin.save({
    groupName: state.selectedGroupName,
    lessons: lessons
      .filter((lesson) => lesson.date >= iso)
      .slice(0, 30)
      .map((lesson) => ({
        id: String(lesson.id),
        date: lesson.date,
        startTime: String(lesson.start_time).slice(0, 5),
        endTime: String(lesson.end_time).slice(0, 5),
        subject: lesson.subject,
        room: lesson.room || "",
        teacher: lesson.teacher || "",
      })),
  });
}
```

Вызовите `syncWidget(state.lessons)` в конце `loadWeek()`.

Готовый мост также лежит в `widget-bridge.js`.

---

## 7. Обновление виджета

Плагин после записи вызывает:

```swift
WidgetCenter.shared.reloadAllTimelines()
```

Дополнительно можно обновлять виджет при возврате приложения в foreground.

---

## 8. Ограничения

- Виджет показывает только данные, которые приложение уже загрузило.
- Без сети виджет покажет последний кэш.
- iOS ограничивает частоту обновлений виджетов; не рассчитывайте на real-time.
- Для App Store нужны иконки, скриншоты и политика конфиденциальности.
- Не встраивайте `service_role` key в приложение. Только `anon key` и RLS.

---

## 9. Что менять при смене дизайна

| Файл | Что внутри |
|---|---|
| `ios/KitisWidget.swift` | UI виджета, таймлайн, размеры |
| `ios/KitisWidgetData.swift` | модель данных, App Group, чтение/запись |
| `ios/KitisWidgetBundle.swift` | точка входа расширения |
| `ios/KitisWidgetPlugin.swift` | Capacitor-плагин `KitisWidget.save` |
| `widget-bridge.js` | JS-обёртка и подготовка данных |

---

## 10. Проверка

1. Запустите приложение на симуляторе.
2. Выберите группу, дождитесь загрузки недели.
3. Добавьте виджет: долгое нажатие на домашнем экране → **+** → «Расписание».
4. Если виджет пуст — проверьте в Xcode `UserDefaults(suiteName:)` и App Group.
5. Перезапустите симулятор: `Device → Erase All Content and Settings` помогает при
   проблемах с App Group.
