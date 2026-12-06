/* ============================================================
   Расписание КИТИС — app.js
   Vanilla JS, без фреймворков.
   ============================================================ */

(() => {
  "use strict";

  const CFG = window.APP_CONFIG || {};
  const LS = {
    theme: "kitis.theme",
    groupId: "kitis.groupId",
    groupName: "kitis.groupName",
    groupsCache: "kitis.groupsCache",
    lessonsCache: "kitis.lessonsCache",
    lastSync: "kitis.lastSync",
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const initialTab = new URLSearchParams(window.location.search).get("tab");
  const state = {
    supabase: null,
    groups: [],
    selectedGroupId: localStorage.getItem(LS.groupId) || "",
    selectedGroupName: localStorage.getItem(LS.groupName) || "",
    lessons: [],
    weekStart: startOfWeek(new Date()),
    selectedDate: todayIso(),
    tab: ["today", "week", "settings"].includes(initialTab) ? initialTab : "today",
    lastSync: readJson(LS.lastSync, null),
    loading: false,
  };

  let loadWeekToken = 0;

  // ----------------------------- утилиты -----------------------------

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // localStorage может быть переполнен — не падаем.
    }
  }

  function pad(value) {
    return String(value).padStart(2, "0");
  }

  function todayIso() {
    return isoDate(new Date());
  }

  function isoDate(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function parseIso(value) {
    const [year, month, day] = value.split("-").map(Number);
    return new Date(year, month - 1, day);
  }

  function startOfWeek(date) {
    const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const day = copy.getDay(); // 0 = Sunday
    const diff = day === 0 ? -6 : 1 - day; // Monday
    copy.setDate(copy.getDate() + diff);
    return copy;
  }

  function addDays(date, amount) {
    const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    copy.setDate(copy.getDate() + amount);
    return copy;
  }

  function sameDay(a, b) {
    return isoDate(a) === isoDate(b);
  }

  function formatLongDate(date) {
    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(date);
  }

  function formatShortDate(date) {
    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "long",
    }).format(date);
  }

  function formatWeekday(date, style = "long") {
    return new Intl.DateTimeFormat("ru-RU", { weekday: style }).format(date);
  }

  function capitalize(value) {
    return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
  }

  function formatTime(value) {
    if (!value) return "";
    return String(value).slice(0, 5);
  }

  function formatSync(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  }

  function lessonTypeLabel(type) {
    const labels = {
      lecture: "лекция",
      seminar: "семинар",
      lab: "лаборатория",
      exam: "экзамен",
      other: "",
    };
    return labels[type] || "";
  }

  function subgroupLabel(subgroup) {
    if (subgroup === "1") return "1 подгруппа";
    if (subgroup === "2") return "2 подгруппа";
    return "";
  }

  function showToast(message, duration = 3200) {
    const toast = $("#toast");
    if (!toast) return;
    toast.textContent = message;
    toast.hidden = false;
    requestAnimationFrame(() => toast.classList.add("is-visible"));
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => {
      toast.classList.remove("is-visible");
      setTimeout(() => {
        toast.hidden = true;
      }, 200);
    }, duration);
  }

  // ----------------------------- тема -----------------------------

  function applyTheme(theme) {
    const safeTheme = theme === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = safeTheme;
    localStorage.setItem(LS.theme, safeTheme);

    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", safeTheme === "light" ? "#f4f4f8" : "#07070a");

    const toggle = $("#theme-toggle");
    if (toggle) toggle.setAttribute("aria-checked", safeTheme === "light" ? "true" : "false");
  }

  function toggleTheme() {
    const current = document.documentElement.dataset.theme;
    applyTheme(current === "light" ? "dark" : "light");
  }

  // ----------------------------- конфигурация -----------------------------

  function configIsPlaceholder() {
    return (
      !CFG.SUPABASE_URL ||
      !CFG.SUPABASE_ANON_KEY ||
      CFG.SUPABASE_URL.includes("YOUR_PROJECT_REF") ||
      CFG.SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_ANON_KEY")
    );
  }

  function showSetup() {
    $("#onboarding").hidden = true;
    $("#main").hidden = true;
    $("#setup").hidden = false;
  }

  function showOnboarding() {
    $("#setup").hidden = true;
    $("#main").hidden = true;
    $("#onboarding").hidden = false;
    renderGroupList();
    setTimeout(() => $("#group-search")?.focus(), 120);
  }

  function showMain() {
    $("#setup").hidden = true;
    $("#onboarding").hidden = true;
    $("#main").hidden = false;
    setTab(state.tab);
  }

  // ----------------------------- группы -----------------------------

  function renderGroupList() {
    const list = $("#group-list");
    const status = $("#groups-status");
    if (!list) return;

    const query = ($("#group-search")?.value || "").trim().toLowerCase();
    const filtered = state.groups.filter((group) =>
      group.name.toLowerCase().includes(query),
    );

    list.textContent = "";

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "muted small";
      empty.style.padding = "14px 4px";
      empty.textContent = state.groups.length
        ? "Ничего не найдено"
        : "Группы ещё не загружены. Проверьте интернет и настройку Supabase.";
      list.appendChild(empty);
      status.hidden = true;
      return;
    }

    for (const group of filtered) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "group-item";
      button.dataset.groupId = group.id;
      button.dataset.groupName = group.name;
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", String(group.id === state.selectedGroupId));

      if (group.id === state.selectedGroupId) button.classList.add("is-selected");

      const name = document.createElement("span");
      name.className = "group-item-name";
      name.textContent = group.name;

      const check = document.createElement("span");
      check.className = "group-item-check";
      check.textContent = "✓";

      button.append(name, check);
      list.appendChild(button);
    }

    const confirm = $("#confirm-group");
    if (confirm) confirm.disabled = !state.selectedGroupId;

    status.hidden = true;
  }

  function selectGroup(id, name) {
    state.selectedGroupId = id;
    state.selectedGroupName = name;
    renderGroupList();
    const confirm = $("#confirm-group");
    if (confirm) confirm.disabled = false;
  }

  async function loadGroups() {
    const status = $("#groups-status");
    const cached = readJson(LS.groupsCache, []);
    if (Array.isArray(cached) && cached.length) {
      state.groups = cached;
      renderGroupList();
    }

    try {
      const { data, error } = await state.supabase
        .from("groups")
        .select("id,name,external_id")
        .order("name");

      if (error) throw error;
      state.groups = data || [];
      writeJson(LS.groupsCache, state.groups);
      renderGroupList();

      if (!state.groups.length) {
        if (status) {
          status.hidden = false;
          status.textContent =
            "В таблице groups пока пусто. Запустите синхронизацию в админке.";
        }
      }
    } catch (error) {
      if (status) {
        status.hidden = false;
        status.textContent = state.groups.length
          ? "Не удалось обновить список групп — показан сохранённый."
          : "Не удалось загрузить группы. Проверьте Supabase URL/ключ и RLS.";
      }
      console.warn("loadGroups:", error);
    }
  }

  async function confirmGroup() {
    if (!state.selectedGroupId) return;
    localStorage.setItem(LS.groupId, state.selectedGroupId);
    localStorage.setItem(LS.groupName, state.selectedGroupName);
    state.selectedDate = todayIso();
    state.weekStart = startOfWeek(new Date());
    showMain();
    setTab(state.tab);
    await loadWeek();
    await loadLastSync();
  }

  function changeGroup() {
    localStorage.removeItem(LS.groupId);
    localStorage.removeItem(LS.groupName);
    state.selectedGroupId = "";
    state.selectedGroupName = "";
    state.lessons = [];
    showOnboarding();
  }

  // ----------------------------- расписание -----------------------------

  function cacheKey(groupId, from, to) {
    return `${groupId}|${from}|${to}`;
  }

  function readLessonsCache(groupId, from, to) {
    const all = readJson(LS.lessonsCache, {});
    return all[cacheKey(groupId, from, to)] || null;
  }

  function writeLessonsCache(groupId, from, to, lessons) {
    const all = readJson(LS.lessonsCache, {});
    all[cacheKey(groupId, from, to)] = {
      savedAt: new Date().toISOString(),
      lessons,
    };
    writeJson(LS.lessonsCache, all);
  }

  async function loadWeek() {
    if (!state.selectedGroupId) return;

    // Если приложение было открыто с прошлой недели, «Сегодня» должно
    // показывать актуальную неделю, а не старую.
    if (state.tab === "today") {
      const now = new Date();
      const today = isoDate(now);
      const weekEnd = isoDate(addDays(state.weekStart, 6));
      if (today < isoDate(state.weekStart) || today > weekEnd) {
        state.weekStart = startOfWeek(now);
        state.selectedDate = today;
      }
    }

    const token = ++loadWeekToken;
    const groupId = state.selectedGroupId;
    const from = isoDate(state.weekStart);
    const to = isoDate(addDays(state.weekStart, 6));

    const cached = readLessonsCache(groupId, from, to);
    if (cached?.lessons) {
      state.lessons = cached.lessons;
      renderAll();
    }

    try {
      state.loading = true;
      const { data, error } = await state.supabase
        .from("lessons")
        .select("*")
        .eq("group_id", groupId)
        .gte("date", from)
        .lte("date", to)
        .eq("is_hidden", false)
        .order("date", { ascending: true })
        .order("start_time", { ascending: true });

      if (token !== loadWeekToken) return;
      if (error) throw error;

      state.lessons = data || [];
      writeLessonsCache(groupId, from, to, state.lessons);
      renderAll();
    } catch (error) {
      if (token !== loadWeekToken) return;
      console.warn("loadWeek:", error);
      if (!cached?.lessons) {
        state.lessons = [];
        renderAll();
        showToast("Не удалось загрузить расписание. Проверьте интернет.");
      }
    } finally {
      if (token === loadWeekToken) state.loading = false;
    }
  }

  async function loadLastSync() {
    try {
      const { data, error } = await state.supabase
        .from("sync_log")
        .select("started_at,finished_at,status,message,lessons_upserted")
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      state.lastSync = data || null;
      writeJson(LS.lastSync, state.lastSync);
    } catch (error) {
      console.warn("loadLastSync:", error);
    }
    renderSettings();
  }

  // ----------------------------- рендер -----------------------------

  function renderAll() {
    renderToday();
    renderWeek();
    renderSettings();
  }

  function lessonsForDate(dateIso) {
    return state.lessons
      .filter((lesson) => lesson.date === dateIso)
      .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)));
  }

  function createLessonCard(lesson) {
    const card = document.createElement("article");
    card.className = "lesson-card";
    card.dataset.type = lesson.lesson_type || "other";

    const time = document.createElement("div");
    time.className = "lesson-time";
    const start = document.createElement("span");
    start.className = "start";
    start.textContent = formatTime(lesson.start_time);
    const end = document.createElement("span");
    end.className = "end";
    end.textContent = formatTime(lesson.end_time);
    time.append(start, end);

    const body = document.createElement("div");
    body.className = "lesson-body";

    const subject = document.createElement("div");
    subject.className = "lesson-subject";
    subject.textContent = lesson.subject || "Без названия";

    const meta = document.createElement("div");
    meta.className = "lesson-meta";
    const parts = [lesson.teacher, lesson.room].filter(Boolean);
    parts.forEach((part, index) => {
      if (index > 0) {
        const dot = document.createElement("span");
        dot.className = "dot";
        dot.textContent = "·";
        meta.appendChild(dot);
      }
      const span = document.createElement("span");
      span.textContent = part;
      meta.appendChild(span);
    });
    if (!parts.length) {
      const span = document.createElement("span");
      span.textContent = "Детали не указаны";
      meta.appendChild(span);
    }

    const badges = document.createElement("div");
    badges.className = "lesson-badges";
    const typeLabel = lessonTypeLabel(lesson.lesson_type);
    if (typeLabel) {
      const badge = document.createElement("span");
      badge.className = `badge badge--${lesson.lesson_type || "other"}`;
      badge.textContent = typeLabel;
      badges.appendChild(badge);
    }
    const subLabel = subgroupLabel(lesson.subgroup);
    if (subLabel) {
      const badge = document.createElement("span");
      badge.className = "badge badge--subgroup";
      badge.textContent = subLabel;
      badges.appendChild(badge);
    }

    body.append(subject, meta);
    if (badges.childElementCount) body.appendChild(badges);
    card.append(time, body);
    return card;
  }

  function renderLessonList(container, lessons, emptyElement) {
    container.textContent = "";
    if (!lessons.length) {
      if (emptyElement) emptyElement.hidden = false;
      return;
    }
    if (emptyElement) emptyElement.hidden = true;
    const fragment = document.createDocumentFragment();
    lessons.forEach((lesson) => fragment.appendChild(createLessonCard(lesson)));
    container.appendChild(fragment);
  }

  function renderToday() {
    const today = new Date();
    const iso = isoDate(today);

    const weekday = $("#today-weekday");
    const date = $("#today-date");
    if (weekday) weekday.textContent = capitalize(formatWeekday(today));
    if (date) date.textContent = formatLongDate(today);

    renderLessonList($("#today-list"), lessonsForDate(iso), $("#today-empty"));
  }

  function goToDate(target) {
    const targetWeekStart = startOfWeek(target);
    const weekChanged = isoDate(targetWeekStart) !== isoDate(state.weekStart);

    state.selectedDate = isoDate(target);
    if (weekChanged) {
      state.weekStart = targetWeekStart;
      loadWeek();
    }
    renderWeek();
  }

  function shiftWeek(delta) {
    goToDate(addDays(parseIso(state.selectedDate), delta * 7));
  }

  function renderWeek() {
    const strip = $("#week-strip");
    if (!strip) return;

    const today = todayIso();
    const days = Array.from({ length: 7 }, (_, index) => addDays(state.weekStart, index));

    const selected = parseIso(state.selectedDate);
    const selectedInWeek =
      selected >= state.weekStart && selected < addDays(state.weekStart, 7);

    if (!selectedInWeek) {
      state.selectedDate = isoDate(state.weekStart);
    }

    const range = $("#week-range");
    if (range) {
      const start = state.weekStart;
      const end = addDays(start, 6);
      range.textContent =
        start.getFullYear() === end.getFullYear()
          ? `${formatShortDate(start)} – ${formatShortDate(end)}`
          : `${formatShortDate(start)} ${start.getFullYear()} – ${formatShortDate(end)} ${end.getFullYear()}`;
    }

    strip.textContent = "";
    for (const day of days) {
      const iso = isoDate(day);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "week-day";
      button.dataset.date = iso;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", String(iso === state.selectedDate));

      if (iso === state.selectedDate) button.classList.add("is-active");
      if (iso === today) button.classList.add("is-today");

      const name = document.createElement("span");
      name.className = "week-day-name";
      name.textContent = formatWeekday(day, "short").replace(".", "");

      const number = document.createElement("span");
      number.className = "week-day-num";
      number.textContent = String(day.getDate());

      button.append(name, number);
      strip.appendChild(button);
    }

    const label = $("#week-label");
    if (label) {
      const selectedDay = parseIso(state.selectedDate);
      label.textContent = `${capitalize(formatWeekday(selectedDay))}, ${formatLongDate(selectedDay)}`;
    }

    // Для будущих недель, которые ещё не опубликованы, показываем понятный текст.
    const weekStartIso = isoDate(state.weekStart);
    const weekEndIso = isoDate(addDays(state.weekStart, 7));
    const weekHasLessons = state.lessons.some(
      (lesson) => lesson.date >= weekStartIso && lesson.date < weekEndIso,
    );
    const weekEmpty = $("#week-empty");
    if (weekEmpty) {
      const title = weekEmpty.querySelector(".empty-title");
      const subtitle = weekEmpty.querySelector(".empty-subtitle");
      const isFutureWeek = state.weekStart > startOfWeek(new Date());
      if (!weekHasLessons && isFutureWeek) {
        if (title) title.textContent = "Пока не опубликовано";
        if (subtitle) {
          subtitle.textContent = "Расписание на эту неделю появится автоматически";
        }
      } else {
        if (title) title.textContent = "Пар нет";
        if (subtitle) subtitle.textContent = "В этот день занятий нет";
      }
    }

    renderLessonList(
      $("#week-list"),
      lessonsForDate(state.selectedDate),
      weekEmpty,
    );
  }

  function renderSettings() {
    const group = $("#settings-group");
    if (group) group.textContent = state.selectedGroupName || "—";

    const pill = $("#group-pill-text");
    if (pill) pill.textContent = state.selectedGroupName || "—";

    const last = $("#settings-last-sync");
    if (last) {
      last.textContent = state.lastSync?.started_at
        ? formatSync(state.lastSync.started_at)
        : "—";
    }

    const toggle = $("#theme-toggle");
    if (toggle) {
      toggle.setAttribute(
        "aria-checked",
        document.documentElement.dataset.theme === "light" ? "true" : "false",
      );
    }
  }

  // ----------------------------- вкладки -----------------------------

  function setTab(tab) {
    state.tab = ["today", "week", "settings"].includes(tab) ? tab : "today";

    $$(".tab").forEach((button) => {
      const active = button.dataset.tab === state.tab;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });

    $("#screen-today").hidden = state.tab !== "today";
    $("#screen-week").hidden = state.tab !== "week";
    $("#screen-settings").hidden = state.tab !== "settings";

    const kicker = $("#topbar-kicker");
    const title = $("#topbar-title");

    if (state.tab === "today") {
      if (kicker) kicker.textContent = "Сегодня";
      if (title) title.textContent = capitalize(formatShortDate(new Date()));

      // Если пользователь листал другие недели, «Сегодня» должно вернуть
      // текущую неделю, иначе данные будут от чужой недели.
      const currentWeekStart = startOfWeek(new Date());
      if (isoDate(state.weekStart) !== isoDate(currentWeekStart)) {
        state.weekStart = currentWeekStart;
        state.selectedDate = todayIso();
        loadWeek();
      }

      renderToday();
    } else if (state.tab === "week") {
      if (kicker) kicker.textContent = "Неделя";
      if (title) title.textContent = "Расписание";
      renderWeek();
    } else {
      if (kicker) kicker.textContent = "Настройки";
      if (title) title.textContent = "Профиль";
      renderSettings();
    }

    // Перезапускаем анимацию появления экрана.
    const activeScreen = $(`#screen-${state.tab}`);
    if (activeScreen) {
      activeScreen.style.animation = "none";
      void activeScreen.offsetWidth;
      activeScreen.style.animation = "";
    }
  }

  // ----------------------------- обновление из источника -----------------------------

  async function refreshNow() {
    const button = $("#refresh-now");
    const label = $("#refresh-label");
    if (!button || !label || button.disabled) return;

    button.disabled = true;
    label.textContent = "Обновляю…";

    try {
      const { data, error } = await state.supabase.functions.invoke("public-sync", {
        body: {},
      });

      // supabase-js кладёт тело ошибки в error.context (Response).
      if (error) {
        let detail = "";
        try {
          const body = await error.context?.json?.();
          if (body?.error) detail = body.error;
          else if (body?.message) detail = body.message;
        } catch {
          // ignore
        }
        if (detail) throw new Error(detail);
        throw error;
      }
      if (!data?.ok) throw new Error(data?.error || "Синхронизация не удалась");

      if (data.skipped) {
        showToast(data.message || "Синхронизация была недавно.");
      } else {
        const sync = data.sync || {};
        showToast(
          `Готово: пар — ${sync.lessons ?? "?"}, групп — ${sync.groups ?? "?"}`,
          4200,
        );
      }

      await loadGroups();
      await loadWeek();
      await loadLastSync();
    } catch (error) {
      console.warn("refreshNow:", error);
      const msg = String(error?.message || error || "");
      if (/Failed to send a request to the Edge Function|Failed to fetch|NetworkError|Load failed/i.test(msg)) {
        showToast("Не удалось связаться с сервером. Проверьте интернет и попробуйте ещё раз.");
      } else {
        showToast(`Не удалось обновить: ${msg}`);
      }
    } finally {
      button.disabled = false;
      label.textContent = "Обновить сейчас";
    }
  }

  // ----------------------------- онлайн/офлайн -----------------------------

  function updateOnlineStatus() {
    const banner = $("#offline-banner");
    if (banner) banner.hidden = navigator.onLine;
  }

  // ----------------------------- свайпы -----------------------------

  function setupSwipe() {
    const screen = $("#screen-week");
    if (!screen) return;

    let startX = 0;
    let startY = 0;
    let tracking = false;

    screen.addEventListener(
      "touchstart",
      (event) => {
        if (event.touches.length !== 1) return;
        const touch = event.touches[0];
        startX = touch.clientX;
        startY = touch.clientY;
        tracking = true;
      },
      { passive: true },
    );

    screen.addEventListener(
      "touchend",
      (event) => {
        if (!tracking) return;
        tracking = false;
        const touch = event.changedTouches[0];
        if (!touch) return;

        const dx = touch.clientX - startX;
        const dy = touch.clientY - startY;
        if (Math.abs(dx) < 55 || Math.abs(dy) > 70) return;

        const current = parseIso(state.selectedDate);
        const next = addDays(current, dx < 0 ? 1 : -1);

        // Переход через границу недели автоматически листает неделю.
        goToDate(next);
      },
      { passive: true },
    );
  }

  // ----------------------------- события -----------------------------

  function bindEvents() {
    $("#group-search")?.addEventListener("input", renderGroupList);

    $("#group-list")?.addEventListener("click", (event) => {
      const button = event.target.closest(".group-item");
      if (!button) return;
      selectGroup(button.dataset.groupId, button.dataset.groupName);
    });

    $("#confirm-group")?.addEventListener("click", confirmGroup);

    $("#change-group")?.addEventListener("click", changeGroup);
    $("#group-pill")?.addEventListener("click", () => {
      state.tab = "settings";
      setTab("settings");
    });

    $("#refresh-now")?.addEventListener("click", refreshNow);
    $("#theme-toggle")?.addEventListener("click", toggleTheme);

    $$(".tab").forEach((button) => {
      button.addEventListener("click", () => setTab(button.dataset.tab));
    });

    $("#week-strip")?.addEventListener("click", (event) => {
      const button = event.target.closest(".week-day");
      if (!button) return;
      state.selectedDate = button.dataset.date;
      renderWeek();
    });

    $("#prev-week")?.addEventListener("click", () => shiftWeek(-1));
    $("#next-week")?.addEventListener("click", () => shiftWeek(1));

    document.addEventListener("keydown", (event) => {
      if (state.tab !== "week") return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;

      const current = parseIso(state.selectedDate);
      const next = addDays(current, event.key === "ArrowRight" ? 1 : -1);
      goToDate(next);
    });

    window.addEventListener("online", () => {
      updateOnlineStatus();
      showToast("Сеть вернулась — обновляю расписание.");
      loadWeek();
      loadLastSync();
    });

    window.addEventListener("offline", updateOnlineStatus);

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      if (!state.selectedGroupId) return;
      loadWeek();
      loadLastSync();
    });

    setupSwipe();
  }

  // ----------------------------- старт -----------------------------

  async function init() {
    applyTheme(localStorage.getItem(LS.theme) === "light" ? "light" : "dark");
    updateOnlineStatus();

    if (configIsPlaceholder()) {
      showSetup();
      return;
    }

    if (!window.supabase?.createClient) {
      showSetup();
      return;
    }

    state.supabase = window.supabase.createClient(
      CFG.SUPABASE_URL,
      CFG.SUPABASE_ANON_KEY,
    );

    bindEvents();

    const hasSavedGroup = Boolean(state.selectedGroupId && state.selectedGroupName);

    if (hasSavedGroup) {
      // Не ждём сеть: сразу показываем экран и сохранённое расписание.
      // loadWeek() успевает отрисовать кеш до первого await.
      showMain();
      setTab(state.tab);
      loadWeek();
      loadLastSync();
    } else {
      showOnboarding();
    }

    await loadGroups();

    if (!hasSavedGroup) {
      // showOnboarding() уже отрисовал список, а loadGroups() обновил его
      // или показал текст ошибки. Повторный render скрыл бы ошибку.
      return;
    }

    // Группа могла быть удалена или переименована.
    if (!state.selectedGroupId) {
      state.lessons = [];
      showOnboarding();
      return;
    }

    if (state.groups.length) {
      const savedGroup = state.groups.find((group) => group.id === state.selectedGroupId);
      if (savedGroup) {
        if (savedGroup.name !== state.selectedGroupName) {
          state.selectedGroupName = savedGroup.name;
          localStorage.setItem(LS.groupName, savedGroup.name);
          renderSettings();
        }
      } else {
        localStorage.removeItem(LS.groupId);
        localStorage.removeItem(LS.groupName);
        state.selectedGroupId = "";
        state.selectedGroupName = "";
        state.lessons = [];
        showOnboarding();
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  // На случай, если pwa.js захочет показать сообщение.
  window.kitisToast = showToast;
})();
