# Расписание КИТИС

> **Впервые делаете такое?** Начните с [`START_HERE.md`](START_HERE.md) — там
> все шаги расписаны максимально подробно, с описанием, куда нажимать.

iOS-style PWA с расписанием учебных групп КИТИС. Данные автоматически забираются с
`http://94.72.18.202:8083/`, хранятся в Supabase и работают офлайн после первого
открытия.

- **Фронтенд:** чистый HTML + CSS + Vanilla JS, без фреймворков.
- **Бэкенд:** Supabase Postgres + Edge Functions.
- **Хостинг:** GitHub Pages (статика).
- **Админка:** `admin.html` — пароль, ручные пары, запуск синхронизации.
- **PWA:** устанавливается на iPhone/Android, тёмная и светлая темы.
- **Синхронизация:** GitHub Actions каждые 30 минут + кнопка «Обновить сейчас».

---

## Содержание

1. [Что понадобится](#1-что-понадобится)
2. [Структура проекта](#2-структура-проекта)
3. [Быстрый старт за 10 шагов](#3-быстрый-старт-за-10-шагов)
4. [Подробно: Supabase](#4-подробно-supabase)
5. [Подробно: фронтенд локально](#5-подробно-фронтенд-локально)
6. [Подробно: GitHub Pages](#6-подробно-github-pages)
7. [Подробно: синхронизация и cron](#7-подробно-синхронизация-и-cron)
8. [Админка](#8-админка)
9. [Как устроен парсер](#9-как-устроен-парсер)
10. [Безопасность](#10-безопасность)
11. [FAQ и ошибки](#11-faq-и-ошибки)
12. [Phase 2: Capacitor и виджет iOS](#12-phase-2-capacitor-и-виджет-ios)

---

## 1. Что понадобится

| Что | Зачем | Цена |
|---|---|---|
| Аккаунт [GitHub](https://github.com) | репозиторий и GitHub Pages | бесплатно |
| Аккаунт [Supabase](https://supabase.com) | база и Edge Functions | бесплатный тариф подходит |
| [Supabase CLI](https://supabase.com/docs/guides/cli) | миграция и деплой функций | бесплатно |
| Node.js 18+ (необязательно) | только для Capacitor в Phase 2 | бесплатно |
| Телефон iPhone/Android | проверить установку PWA | — |

> Компьютер нужен только для первичной настройки. Дальше всё работает с телефона.

---

## 2. Структура проекта

```text
.
├── index.html                  # PWA: онбординг, «Сегодня», «Неделя», настройки
├── admin.html                  # админка
├── styles.css                  # iOS-стили, тёмная/светлая тема
├── app.js                      # логика PWA
├── admin.js                    # логика админки
├── pwa.js                      # регистрация SW, обновления, iOS-подсказка
├── service-worker.js           # офлайн-оболочка
├── manifest.json               # PWA-манифест
├── config.js                   # Supabase URL + anon key (заполнить)
├── config.example.js           # образец конфига
├── icons/                      # иконки PWA
├── supabase/
│   ├── config.toml             # verify_jwt = false для функций
│   ├── migrations/001_init.sql # таблицы, RLS, индексы
│   └── functions/
│       ├── sync-schedule/      # парсер сайта + upsert
│       ├── admin-action/       # вход, CRUD, ручной синк
│       ├── public-sync/        # кнопка «Обновить сейчас»
│       └── .env.example        # переменные для локального запуска
├── .github/workflows/
│   ├── deploy.yml              # сборка и деплой на GitHub Pages
│   └── sync.yml                # cron-синхронизация каждые 30 минут
├── capacitor-widget/           # скелет iOS-виджета (Phase 2)
├── README.md                   # полная документация
└── START_HERE.md               # пошаговая инструкция для новичка
```

---

## 3. Быстрый старт за 10 шагов

### Шаг 1. Создайте проект Supabase

1. Откройте [supabase.com/dashboard](https://supabase.com/dashboard).
2. **New project**.
3. Запомните:
   - `Project URL` — вида `https://abcd1234.supabase.co`;
   - `anon public key`;
   - `service_role key` (нигде не публикуйте);
   - reference проекта — часть URL до `.supabase.co`.

### Шаг 2. Выполните SQL-миграцию

1. В Supabase откройте **SQL Editor → New query**.
2. Скопируйте целиком `supabase/migrations/001_init.sql`.
3. Нажмите **Run**.

Должны появиться таблицы `groups`, `lessons`, `sync_log`, политики RLS и индексы.

### Шаг 3. Установите и подключите Supabase CLI

```powershell
npm install -g supabase
supabase login
supabase link --project-ref ВАШ_PROJECT_REF
```

`ВАШ_PROJECT_REF` — например `abcd1234` из `https://abcd1234.supabase.co`.

### Шаг 4. Задайте секреты функций

```powershell
supabase secrets set SYNC_SECRET="длинная-случайная-строка-1"
supabase secrets set ADMIN_PASSWORD="ваш-надёжный-пароль"
supabase secrets set ADMIN_TOKEN_SECRET="длинная-случайная-строка-2"
supabase secrets set SOURCE_URL="http://94.72.18.202:8083/"
```

`SUPABASE_URL` и `SUPABASE_SERVICE_ROLE_KEY` Supabase подставляет сам — вручную их
добавлять не нужно.

Сгенерировать случайные строки можно так:

```powershell
# PowerShell
-join ((48..57) + (65..90) + (97..122) | Get-Random -Count 40 | % {[char]$_})
```

### Шаг 5. Задеплойте Edge Functions

```powershell
supabase functions deploy sync-schedule --no-verify-jwt
supabase functions deploy admin-action --no-verify-jwt
supabase functions deploy public-sync --no-verify-jwt
```

`--no-verify-jwt` обязателен: функции сами проверяют `x-sync-token` или админ-токен.

### Шаг 6. Заполните `config.js`

Откройте `config.js` и вставьте:

```js
window.APP_CONFIG = {
  SUPABASE_URL: "https://ВАШ_PROJECT_REF.supabase.co",
  SUPABASE_ANON_KEY: "ВАШ_ANON_KEY",
  FUNCTIONS_URL: "https://ВАШ_PROJECT_REF.supabase.co/functions/v1",
};
```

> `anon key` — публичный ключ. Он защищён RLS: читать можно, писать напрямую нельзя.
> `service_role` во фронтенд не попадает никогда.

### Шаг 7. Проверьте локально

В корне проекта:

```powershell
python -m http.server 8080
```

Откройте `http://localhost:8080/`.

Если Python нет:

```powershell
npx serve .
```

### Шаг 8. Запустите первую синхронизацию

1. Откройте `http://localhost:8080/admin.html`.
2. Введите `ADMIN_PASSWORD`.
3. Нажмите **Синхронизировать**.
4. Дождитесь сообщения вида «Синк готов: групп — 60, пар — …».
5. Откройте главную, выберите группу.

Первый синк обычно занимает 10–60 секунд: он скачивает 60 страниц групп.
Если исходный сайт медленный — до пары минут.

### Шаг 9. Выложите на GitHub Pages

```powershell
git init
git add .
git commit -m "KITIS schedule PWA"
git branch -M main
git remote add origin https://github.com/ВАШ_ЛОГИН/kitis-schedule.git
git push -u origin main
```

В GitHub:

1. **Settings → Secrets and variables → Actions → New repository secret**:
   - `SUPABASE_URL` = `https://ВАШ_PROJECT_REF.supabase.co`
   - `SUPABASE_ANON_KEY` = ваш anon key
   - `SYNC_SECRET` = тот же секрет, что в Supabase
2. **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Вкладка **Actions** → workflow **Deploy PWA to GitHub Pages** → дождитесь зелёной галочки.

Сайт будет доступен по адресу:

```text
https://ВАШ_ЛОГИН.github.io/kitis-schedule/
```

### Шаг 10. Установите PWA на телефон

**iPhone / iPad (Safari):**

1. Откройте сайт в Safari.
2. Кнопка **Поделиться** (квадрат со стрелкой).
3. **На экран «Домой»** → **Добавить**.

**Android (Chrome):**

1. Откройте сайт.
2. Меню ⋮ → **Установить приложение** / **Добавить на главный экран**.

Готово. Расписание кешируется, последняя загруженная неделя доступна офлайн.

---

## 4. Подробно: Supabase

### 4.1. Таблицы

**`groups`**

| Поле | Тип | Смысл |
|---|---|---|
| `id` | uuid | внутренний id |
| `name` | text | «С25-1», «СОД25-2К» |
| `external_id` | text | `cg67` — имя страницы на сайте |
| `created_at` | timestamptz | когда появилась |

**`lessons`**

| Поле | Тип | Смысл |
|---|---|---|
| `id` | uuid | id пары |
| `group_id` | uuid | ссылка на группу |
| `date` | date | дата занятия |
| `start_time`, `end_time` | time | время пары |
| `subject` | text | предмет |
| `teacher` | text | преподаватель |
| `room` | text | аудитория |
| `lesson_type` | text | `lecture`, `seminar`, `lab`, `exam`, `other` |
| `subgroup` | text | `all`, `1`, `2` |
| `external_hash` | text | стабильный ключ синхронизации |
| `is_manual` | boolean | пару правил администратор |
| `is_hidden` | boolean | синхронизированную пару «удалили» в админке |
| `updated_at` | timestamptz | обновление |

**`sync_log`** — история запусков: статус, сообщение, сколько пар записано.

### 4.2. RLS

- `anon` и `authenticated` могут **только читать** `groups`, `lessons`, `sync_log`.
- Запись идёт только через `service_role` внутри Edge Functions.
- Прямой `insert/update/delete` из браузера невозможен.

### 4.3. Почему `--no-verify-jwt`

У функций своя авторизация:

- `sync-schedule` — заголовок `x-sync-token`;
- `admin-action` — подписанный HMAC-токен после ввода пароля;
- `public-sync` — публичная, но с кулдауном 5 минут.

Если оставить стандартную проверку JWT, GitHub Actions и кнопка обновления получат
`401` до того, как функция начнёт работу.

### 4.4. Локальный запуск функций (необязательно)

```powershell
copy supabase\functions\.env.example supabase\functions\.env
# заполните .env
supabase functions serve --env-file supabase/functions/.env
```

---

## 5. Подробно: фронтенд локально

### 5.1. Запуск

Service worker требует `http://` или `https://`, поэтому просто открыть
`index.html` двойным кликом нельзя — нужен локальный сервер.

```powershell
python -m http.server 8080
```

или

```powershell
npx serve .
```

### 5.2. Первый запуск

1. Появится экран выбора группы.
2. Найдите группу через поиск.
3. Нажмите на неё → **Это моя группа**.
4. Откроется «Сегодня».

### 5.3. Экраны

- **Сегодня** — пары текущего дня. Если вы листали другие недели, вкладка
  автоматически возвращает текущую.
- **Неделя** — 7 дней, стрелки `‹`/`›` для перехода по неделям, свайп
  влево/вправо по дням (на границе неделя переключается сама), стрелки
  клавиатуры на компьютере.
- **Настройки** — группа, последняя синхронизация, «Обновить сейчас», тема, админка.

### 5.4. Офлайн

- Список групп и загруженная неделя кешируются в `localStorage`.
- Оболочка приложения кешируется service worker'ом.
- При отсутствии сети показывается баннер «Нет сети — показано последнее
  сохранённое расписание».
- Кнопка «Обновить сейчас» без сети покажет ошибку, но данные останутся.

---

## 6. Подробно: GitHub Pages

### 6.1. Workflow деплоя

`.github/workflows/deploy.yml`:

1. Копирует только нужные файлы в `dist/` (исходный анализ сайта и `.env` не
   попадают в артефакт).
2. Генерирует `dist/config.js` из GitHub Secrets.
3. Добавляет `.nojekyll`.
4. Подставляет в service worker новую версию кеша, чтобы телефоны получили
   обновление, а не старые файлы.
5. Публикует через `actions/deploy-pages`.

### 6.2. Обязательные secrets

| Secret | Где взять |
|---|---|
| `SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
| `SUPABASE_ANON_KEY` | Supabase → Project Settings → API → anon public |
| `SYNC_SECRET` | вы придумали на шаге 4 |

### 6.3. Обновление сайта

Любой `git push` в `main` перезапускает деплой. Через 1–2 минуты сайт обновится.
На телефоне PWA покажет баннер «Доступно обновление» → **Обновить**.

### 6.4. Свой домен (необязательно)

GitHub → **Settings → Pages → Custom domain**. Для PWA нужен HTTPS — GitHub выдаёт
сертификат автоматически.

---

## 7. Подробно: синхронизация и cron

### 7.1. Как работает синк

`sync-schedule`:

1. Проверяет `x-sync-token`.
2. Загружает главную страницу источника.
3. Загружает `cg.htm` — список групп.
4. Загружает `cg<id>.htm` для каждой группы (параллельно, по умолчанию 6).
5. Декодирует `windows-1251`.
6. Парсит `table.inf`: даты, номера пар, предмет, аудиторию, преподавателя,
   подгруппы.
7. Считает `external_hash` и делает `upsert`.
8. Удаляет устаревшие синхронизированные пары за загруженные даты.
9. Чистит пары старше `RETENTION_DAYS` (по умолчанию 30 дней).
10. Пишет результат в `sync_log`.

### 7.2. GitHub Actions cron

`.github/workflows/sync.yml` запускается:

- по расписанию `*/30 * * * *` — каждые 30 минут;
- вручную: **Actions → Sync schedule from KITIS → Run workflow**.

GitHub может задерживать cron на 5–20 минут — это нормально.

### 7.3. Кнопка «Обновить сейчас»

Вызывает `public-sync`, которая:

- проверяет, не было ли синка за последние 5 минут;
- если нет — вызывает `sync-schedule` с секретом на сервере;
- возвращает результат.

`SYNC_SECRET` никогда не попадает в браузер.

### 7.4. Альтернатива: Supabase Cron

Если не хотите зависеть от GitHub Actions:

1. Supabase Dashboard → **Integrations → Cron**.
2. Создайте job с HTTP-запросом:

```text
POST https://ВАШ_PROJECT_REF.supabase.co/functions/v1/sync-schedule
Header: x-sync-token: ВАШ_SYNC_SECRET
Body: {}
```

3. Расписание: `*/30 * * * *`.

### 7.5. Переменные окружения функций

| Переменная | Обязательна | По умолчанию | Смысл |
|---|---|---|---|
| `SYNC_SECRET` | да | — | токен для `sync-schedule` |
| `ADMIN_PASSWORD` | да | — | пароль админки |
| `ADMIN_TOKEN_SECRET` | рекомендуется | производный | подпись админ-токена |
| `SOURCE_URL` | нет | `http://94.72.18.202:8083/` | источник |
| `SYNC_MAX_GROUPS` | нет | `0` (все) | ограничить число групп для теста |
| `SYNC_CONCURRENCY` | нет | `6` | параллельных загрузок |
| `RETENTION_DAYS` | нет | `30` | сколько дней хранить |
| `ALLOWED_ORIGIN` | нет | `*` | CORS для своих доменов |

---

## 8. Админка

Адрес: `https://ВАШ_САЙТ/admin.html`.

### 8.1. Вход

- Пароль — `ADMIN_PASSWORD` из секретов Supabase.
- В браузере хранится только подписанный токен на 12 часов.
- Пароль в `localStorage` не сохраняется.

### 8.2. Что можно делать

- Смотреть пары на неделю, фильтровать по группе.
- Переключать недели.
- Добавлять пару вручную.
- Редактировать пару.
- Удалять пару.
- Запускать полную синхронизацию.

### 8.3. Ручные правки и синк

- Созданная или отредактированная в админке пара получает `is_manual = true`.
- Синк **не трогает** слоты с `is_manual = true` или `is_hidden = true`.
- Если ручная пара создаётся на месте синхронизированной, синхронизированная
  сразу скрывается, чтобы в приложении не было дубля.
- Удаление синхронизированной пары делает её скрытой, а не физически удаляет —
  иначе синк вернул бы её.
- Полностью ручные пары удаляются физически.

Восстановить скрытую пару можно в SQL Editor:

```sql
update public.lessons
set is_hidden = false, is_manual = false
where id = 'UUID_ПАРЫ';
```

---

## 9. Как устроен парсер

### 9.1. Источник

- Главная: `http://94.72.18.202:8083/` — только меню.
- Группы: `cg.htm` — 60 групп, ссылки `cg107.htm`, `cg67.htm`, …
- Расписание группы: `cg<id>.htm`.
- Кодировка: `windows-1251`.
- Таблица: `table.inf`.

### 9.2. Строки

```html
<TR>
  <TD class=hd rowspan="7">30.11.2026<br>Пн</TD>
  <TD class=hd>2</TD>
  <TD class=ur colspan="2">
    <A class=z1>История архитектуры</A>
    <A class=z2>208м</A><BR>
    <A class=z3>Леонова А.Е.</A>
  </TD>
</TR>
```

- `z1` — предмет;
- `z2` — аудитория;
- `z3` — преподаватель;
- `td.nul` — пустая пара;
- `colspan="2"` — вся группа;
- две ячейки `colspan="1"` — 1-я и 2-я подгруппы.

### 9.3. Время звонков

Взято с картинки `images/bell_shedule.png`:

**Понедельник**

| Пара | Время |
|---|---|
| 1 | 08:30–09:00 |
| 2 | 09:10–10:30 |
| 3 | 10:40–12:00 |
| 4 | 12:20–13:40 |
| 5 | 13:50–15:10 |
| 6 | 16:00–17:20 |
| 7 | 17:30–18:50 |

**Вторник–суббота**

| Пара | Время |
|---|---|
| 1 | 08:30–10:00 |
| 2 | 10:10–11:40 |
| 3 | 12:10–13:40 |
| 4 | 13:50–15:20 |
| 5 | 15:30–17:00 |
| 6 | 17:10–18:40 |
| 7 | 18:50–20:20 (запас) |

Если вуз поменяет звонки — отредактируйте `MONDAY_TIMES` и `MAIN_TIMES` в
`supabase/functions/sync-schedule/index.ts` и передеплойте функцию.

### 9.4. Тип пары

Определяется по названию предмета:

- «экзамен», «зачёт» → `exam`;
- «лаборатор» → `lab`;
- «лекц» → `lecture`;
- «практик», «семинар», «(пр)» → `seminar`;
- иначе → `other`.

---

## 10. Безопасность

- `anon key` публичен — это нормально, доступ ограничен RLS.
- `service_role key` **никогда** не кладите в `config.js`, GitHub Pages или мобильное
  приложение.
- `SYNC_SECRET` и `ADMIN_PASSWORD` храните только в Supabase Secrets и GitHub
  Secrets.
- Пароль админки должен быть длинным (20+ символов).
- `admin.html` не индексируется (`noindex`), но сам по себе не является защитой —
  защищает только пароль на Edge Function.
- `public-sync` имеет кулдаун 5 минут, чтобы нельзя было спамить синком.
- Для дополнительной защиты можно ограничить `ALLOWED_ORIGIN` своим доменом.

---

## 11. FAQ и ошибки

<details>
<summary><b>«Нужна настройка» вместо приложения</b></summary>

`config.js` содержит заглушки `YOUR_PROJECT_REF` / `YOUR_SUPABASE_ANON_KEY`.
Вставьте реальные значения из Supabase → Project Settings → API.
</details>

<details>
<summary><b>Группы не загружаются / пустой список</b></summary>

1. Проверьте `SUPABASE_URL` и `SUPABASE_ANON_KEY`.
2. Выполнена ли миграция `001_init.sql`?
3. Есть ли политика `groups_select_public`?
4. Запущен ли первый синк в админке?

В SQL Editor:

```sql
select count(*) from public.groups;
select * from public.sync_log order by started_at desc limit 5;
```
</details>

<details>
<summary><b>Синк возвращает 401 Unauthorized</b></summary>

`x-sync-token` не совпадает с `SYNC_SECRET`. Проверьте:

```powershell
supabase secrets list
```

и тот же секрет в GitHub Actions.
</details>

<details>
<summary><b>Синк возвращает 500 «Не удалось загрузить…»</b></summary>

Источник `94.72.18.202:8083` недоступен или отвечает слишком долго. Откройте его в
браузере. Функция делает 3 попытки с таймаутом 20 секунд на запрос.
</details>

<details>
<summary><b>Синк пишет «пар: 0»</b></summary>

1. Откройте `http://94.72.18.202:8083/cg.htm` — есть ли группы?
2. Откройте страницу группы, например `cg67.htm` — есть ли `table.inf`?
3. Проверьте `sync_log.message` — там число групп и ошибки.
4. Если сайт изменил вёрстку, поправьте `parseSchedule` в
   `supabase/functions/sync-schedule/index.ts`.
</details>

<details>
<summary><b>Кракозябры вместо русских названий</b></summary>

Источник в `windows-1251`. Функция декодирует байты через `TextDecoder("windows-1251")`
с ручным fallback. Если в вашем окружении декодер не поддерживается, fallback-таблица
`CP1251_TABLE` уже встроена. Проверьте, что вы не пересохранили HTML в UTF-8 до
парсинга.
</details>

<details>
<summary><b>Неверное время пар</b></summary>

Время берётся из картинки звонков, а не из HTML. Сверьтесь с разделом 9.3 и
поправьте таблицы `MONDAY_TIMES` / `MAIN_TIMES`.
</details>

<details>
<summary><b>Подгруппы отображаются неправильно</b></summary>

В источнике `colspan="2"` — вся группа, две ячейки `colspan="1"` — подгруппы 1 и 2.
Парсер учитывает `colspan`. Если вуз добавит третий столбец, логику `slot` нужно
расширить.
</details>

<details>
<summary><b>Админка: «Сессия истекла»</b></summary>

Токен живёт 12 часов. Войдите заново. Если ошибка сразу после входа — проверьте,
что `ADMIN_PASSWORD` и `ADMIN_TOKEN_SECRET` заданы и функция передеплоена.
</details>

<details>
<summary><b>Кнопка «Обновить сейчас» пишет «Синхронизация была недавно»</b></summary>

Это кулдаун 5 минут в `public-sync`. Подождите или запустите синк из админки.
</details>

<details>
<summary><b>PWA не устанавливается на iPhone</b></summary>

Устанавливать нужно именно через **Safari** → **Поделиться** → **На экран «Домой»**.
Chrome на iOS не показывает установку PWA. Сайт должен быть на HTTPS.
</details>

<details>
<summary><b>После обновления сайта телефон показывает старое</b></summary>

PWA обновляется через service worker. Закройте и откройте приложение, дождитесь
баннера «Доступно обновление» → **Обновить**. Можно также удалить иконку с экрана
«Домой» и добавить заново.
</details>

<details>
<summary><b>GitHub Pages отдаёт 404</b></summary>

1. **Settings → Pages → Source** должен быть **GitHub Actions**.
2. Workflow `Deploy PWA to GitHub Pages` должен завершиться успешно.
3. Для project-сайта URL заканчивается на `/имя-репозитория/`.
4. В проекте уже относительные пути (`./manifest.json`, `./icons/...`) — они
   работают и в подкаталоге.
</details>

<details>
<summary><b>GitHub Actions не запускается по расписанию</b></summary>

- Cron в GitHub Actions работает только на ветке по умолчанию (`main`).
- В публичном репозитории scheduled workflows могут отключаться после 60 дней
  без активности — включите вручную.
- GitHub не гарантирует точное время, задержка 5–20 минут нормальна.
- Проверьте **Actions → Sync schedule from KITIS → Run workflow** вручную.
</details>

<details>
<summary><b>Можно ли хранить service_role key в приложении?</b></summary>

Нет. Никогда. Все записи идут через Edge Functions, где ключ хранится в секретах
Supabase.
</details>

<details>
<summary><b>Что будет, если источник недоступен неделю?</b></summary>

В базе останутся последние загруженные пары. Через `RETENTION_DAYS` старые
синхронизированные пары начнут удаляться. Увеличьте `RETENTION_DAYS`, если нужна
более длинная история.
</details>

<details>
<summary><b>Как добавить ещё одну группу вручную?</b></summary>

Синк сам добавляет все группы с `cg.htm`. Вручную — только через SQL:

```sql
insert into public.groups (name, external_id)
values ('Новая группа', null);
```
</details>

---

## 12. Phase 2: Capacitor и виджет iOS

В корне лежит папка `capacitor-widget/` со скелетом WidgetKit-виджета и инструкцией.
Кратко:

1. Оберните PWA в Capacitor:
   ```bash
   npm init -y
   npm install @capacitor/core @capacitor/cli @capacitor/ios
   npx cap init "Расписание КИТИС" ru.kitis.schedule --web-dir=.
   npx cap add ios
   npx cap sync ios
   npx cap open ios
   ```
2. В Xcode добавьте **Widget Extension**.
3. Скопируйте файлы из `capacitor-widget/` в проект расширения.
4. Настройте **App Group**, чтобы приложение и виджет делили выбранную группу и
   кэш расписания.
5. Виджет не должен ходить в Supabase с `service_role`. Используйте `anon key` или
   маленький публичный endpoint.

Подробная инструкция — в `capacitor-widget/README.md`.

---

## Команды «сделай ты» (аккаунты и секреты)

Эти действия может выполнить только владелец аккаунтов:

- [ ] Создать проект Supabase.
- [ ] Выполнить `001_init.sql` в SQL Editor.
- [ ] Придумать `SYNC_SECRET`, `ADMIN_PASSWORD`, `ADMIN_TOKEN_SECRET`.
- [ ] Выполнить `supabase login`, `supabase link`, `supabase secrets set …`.
- [ ] Задеплоить три функции.
- [ ] Вставить `SUPABASE_URL` и `SUPABASE_ANON_KEY` в `config.js`.
- [ ] Создать GitHub-репозиторий и запушить код.
- [ ] Добавить GitHub Secrets: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SYNC_SECRET`.
- [ ] Включить GitHub Pages → Source: GitHub Actions.
- [ ] Открыть `admin.html`, войти и нажать «Синхронизировать».
- [ ] Установить PWA на телефон.

---

## Лицензия и данные

Проект — учебный. Расписание принадлежит КИТИС и исходному сайту
`http://94.72.18.202:8083/`. Не публикуйте персональные данные преподавателей в
открытом виде без необходимости; в проекте они используются только для отображения
расписания.
