/* ============================================================
   Админка КИТИС — admin.js
   ============================================================ */

(() => {
  "use strict";

  const CFG = window.APP_CONFIG || {};
  const TOKEN_KEY = "kitis.adminToken";
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const state = {
    supabase: null,
    token: localStorage.getItem(TOKEN_KEY) || "",
    groups: [],
    lessons: [],
    weekStart: startOfWeek(new Date()),
    groupFilter: "",
    stats: null,
    busy: false,
  };

  // ----------------------------- утилиты -----------------------------

  function pad(value) {
    return String(value).padStart(2, "0");
  }

  function isoDate(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function todayIso() {
    return isoDate(new Date());
  }

  function parseIso(value) {
    const [year, month, day] = value.split("-").map(Number);
    return new Date(year, month - 1, day);
  }

  function startOfWeek(date) {
    const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const day = copy.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    copy.setDate(copy.getDate() + diff);
    return copy;
  }

  function addDays(date, amount) {
    const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    copy.setDate(copy.getDate() + amount);
    return copy;
  }

  function formatDate(value) {
    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(parseIso(value));
  }

  function formatWeekday(value, style = "long") {
    return new Intl.DateTimeFormat("ru-RU", { weekday: style }).format(parseIso(value));
  }

  function capitalize(value) {
    return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
  }

  function formatWeekRange(start) {
    const end = addDays(start, 6);
    const startLabel = new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "short",
    }).format(start);
    const endLabel = new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(end);
    return `${startLabel} — ${endLabel}`;
  }

  function formatTime(value) {
    return value ? String(value).slice(0, 5) : "";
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

  function setBusy(value) {
    state.busy = value;
    const sync = $("#sync-button");
    if (sync) {
      sync.disabled = value;
      sync.textContent = value ? "Синхронизирую…" : "Синхронизировать";
    }
  }

  // ----------------------------- API -----------------------------

  async function api(action, payload = {}) {
    const { data, error } = await state.supabase.functions.invoke("admin-action", {
      body: { action, token: state.token, ...payload },
    });

    if (error) {
      let message = error.message || "Ошибка запроса";
      try {
        const parsed = await error.context?.json?.();
        if (parsed?.error) message = parsed.error;
      } catch {
        // ignore
      }
      throw new Error(message);
    }

    if (!data?.ok) throw new Error(data?.error || "Неизвестная ошибка");
    return data;
  }

  // ----------------------------- экраны -----------------------------

  function showLogin(message = "") {
    $("#admin-screen").hidden = true;
    $("#login-screen").hidden = false;
    const error = $("#login-error");
    if (error) error.textContent = message;
    setTimeout(() => $("#password")?.focus(), 120);
  }

  function showAdmin() {
    $("#login-screen").hidden = true;
    $("#admin-screen").hidden = false;
    renderWeekLabel();
  }

  function logout(message = "") {
    state.token = "";
    localStorage.removeItem(TOKEN_KEY);
    showLogin(message);
  }

  // ----------------------------- загрузка -----------------------------

  async function loadGroups() {
    const data = await api("groups");
    state.groups = data.groups || [];
    renderGroupSelects();
  }

  function renderGroupSelects() {
    const filter = $("#group-filter");
    const formSelect = $("#lesson-group");

    if (filter) {
      const current = state.groupFilter;
      filter.textContent = "";
      const all = document.createElement("option");
      all.value = "";
      all.textContent = "Все группы";
      filter.appendChild(all);
      state.groups.forEach((group) => {
        const option = document.createElement("option");
        option.value = group.id;
        option.textContent = group.name;
        filter.appendChild(option);
      });
      filter.value = current;
      if (filter.value !== current) state.groupFilter = filter.value;
    }

    if (formSelect) {
      formSelect.textContent = "";
      state.groups.forEach((group) => {
        const option = document.createElement("option");
        option.value = group.id;
        option.textContent = group.name;
        formSelect.appendChild(option);
      });
    }
  }

  async function loadLessons() {
    const from = isoDate(state.weekStart);
    const to = isoDate(addDays(state.weekStart, 6));

    const data = await api("list", {
      from,
      to,
      group_id: state.groupFilter || undefined,
    });

    state.lessons = data.lessons || [];
    renderLessons();
  }

  async function loadStats() {
    try {
      const data = await api("stats");
      state.stats = data;
      renderStats();
    } catch (error) {
      console.warn("stats:", error);
    }
  }

  async function loadAll() {
    try {
      await loadGroups();
      await Promise.all([loadLessons(), loadStats()]);
    } catch (error) {
      showToast(error.message || String(error));
    }
  }

  // ----------------------------- рендер -----------------------------

  function renderWeekLabel() {
    const label = $("#week-label");
    if (label) label.textContent = formatWeekRange(state.weekStart);
  }

  function renderStats() {
    const root = $("#stats");
    if (!root) return;
    root.textContent = "";

    const last = state.stats?.last_sync;
    const chips = [
      `Групп: ${state.stats?.groups ?? "—"}`,
      `Пар в БД: ${state.stats?.lessons ?? "—"}`,
      last?.started_at
        ? `Синк: ${new Intl.DateTimeFormat("ru-RU", {
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          }).format(new Date(last.started_at))} (${last.status})`
        : "Синка ещё не было",
    ];

    chips.forEach((text) => {
      const chip = document.createElement("span");
      chip.className = "stat-chip";
      chip.textContent = text;
      root.appendChild(chip);
    });
  }

  function renderLessons() {
    const root = $("#lessons-root");
    if (!root) return;

    root.textContent = "";

    if (!state.lessons.length) {
      const empty = document.createElement("div");
      empty.className = "admin-empty";
      empty.textContent = "На этой неделе пар нет. Добавьте вручную или запустите синк.";
      root.appendChild(empty);
      return;
    }

    const byDate = new Map();
    for (const lesson of state.lessons) {
      if (!byDate.has(lesson.date)) byDate.set(lesson.date, []);
      byDate.get(lesson.date).push(lesson);
    }

    const dates = Array.from(byDate.keys()).sort();
    for (const date of dates) {
      const section = document.createElement("section");
      section.className = "admin-day";

      const title = document.createElement("h2");
      title.className = "admin-day-title";
      title.textContent = capitalize(formatWeekday(date));
      const dateSpan = document.createElement("span");
      dateSpan.textContent = formatDate(date);
      title.appendChild(dateSpan);
      section.appendChild(title);

      const lessons = byDate.get(date).sort((a, b) =>
        String(a.start_time).localeCompare(String(b.start_time)),
      );

      for (const lesson of lessons) {
        section.appendChild(createLessonRow(lesson));
      }

      root.appendChild(section);
    }
  }

  function createLessonRow(lesson) {
    const row = document.createElement("article");
    row.className = "admin-lesson";

    const time = document.createElement("div");
    time.className = "admin-lesson-time";
    const start = document.createElement("strong");
    start.textContent = formatTime(lesson.start_time);
    const end = document.createElement("span");
    end.textContent = formatTime(lesson.end_time);
    time.append(start, end);

    const body = document.createElement("div");
    body.className = "admin-lesson-body";

    const subject = document.createElement("div");
    subject.className = "admin-lesson-subject";
    subject.textContent = lesson.subject;

    const meta = document.createElement("div");
    meta.className = "admin-lesson-meta";

    const groupName = lesson.groups?.name || "—";
    const parts = [groupName, lesson.teacher, lesson.room].filter(Boolean);
    parts.forEach((part) => {
      const span = document.createElement("span");
      span.textContent = part;
      meta.appendChild(span);
    });

    if (lesson.subgroup && lesson.subgroup !== "all") {
      const span = document.createElement("span");
      span.textContent = `${lesson.subgroup} п/г`;
      meta.appendChild(span);
    }

    if (lesson.is_manual) {
      const span = document.createElement("span");
      span.textContent = "ручная";
      meta.appendChild(span);
    }

    body.append(subject, meta);

    const actions = document.createElement("div");
    actions.className = "admin-lesson-actions";

    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "btn";
    edit.textContent = "✎";
    edit.title = "Редактировать";
    edit.dataset.editId = lesson.id;

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn btn--danger";
    remove.textContent = "×";
    remove.title = "Удалить";
    remove.dataset.deleteId = lesson.id;

    actions.append(edit, remove);
    row.append(time, body, actions);
    return row;
  }

  // ----------------------------- модалка -----------------------------

  function openModal(lesson = null) {
    const modal = $("#modal");
    if (!modal) return;

    $("#form-error").textContent = "";
    $("#modal-title").textContent = lesson ? "Редактировать пару" : "Новая пара";
    $("#lesson-id").value = lesson?.id || "";
    $("#lesson-group").value = lesson?.group_id || state.groupFilter || state.groups[0]?.id || "";
    $("#lesson-date").value = lesson?.date || todayIso();
    $("#lesson-type").value = lesson?.lesson_type || "other";
    $("#lesson-start").value = formatTime(lesson?.start_time) || "09:10";
    $("#lesson-end").value = formatTime(lesson?.end_time) || "10:30";
    $("#lesson-subject").value = lesson?.subject || "";
    $("#lesson-teacher").value = lesson?.teacher || "";
    $("#lesson-room").value = lesson?.room || "";
    $("#lesson-subgroup").value = lesson?.subgroup || "all";

    modal.hidden = false;
    setTimeout(() => $("#lesson-subject")?.focus(), 100);
  }

  function closeModal() {
    const modal = $("#modal");
    if (modal) modal.hidden = true;
  }

  async function saveLesson(event) {
    event.preventDefault();

    const lesson = {
      id: $("#lesson-id").value || undefined,
      group_id: $("#lesson-group").value,
      date: $("#lesson-date").value,
      lesson_type: $("#lesson-type").value,
      start_time: $("#lesson-start").value,
      end_time: $("#lesson-end").value,
      subject: $("#lesson-subject").value.trim(),
      teacher: $("#lesson-teacher").value.trim(),
      room: $("#lesson-room").value.trim(),
      subgroup: $("#lesson-subgroup").value,
    };

    const errorElement = $("#form-error");
    if (!lesson.group_id) {
      errorElement.textContent = "Выберите группу";
      return;
    }
    if (!lesson.subject) {
      errorElement.textContent = "Введите предмет";
      return;
    }

    const button = $("#save-lesson");
    if (button) button.disabled = true;

    try {
      await api("save", { lesson });
      closeModal();
      showToast("Пара сохранена");
      await Promise.all([loadLessons(), loadStats()]);
    } catch (error) {
      errorElement.textContent = error.message || String(error);
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function deleteLesson(id) {
    if (!window.confirm("Удалить пару?")) return;
    try {
      await api("delete", { id });
      showToast("Пара удалена");
      await Promise.all([loadLessons(), loadStats()]);
    } catch (error) {
      showToast(error.message || String(error));
    }
  }

  async function syncNow() {
    if (state.busy) return;
    setBusy(true);
    try {
      const data = await api("sync");
      const sync = data.sync || {};
      showToast(
        `Синк готов: групп — ${sync.groups ?? "?"}, пар — ${sync.lessons ?? "?"}`,
        4500,
      );
      await Promise.all([loadGroups(), loadLessons(), loadStats()]);
    } catch (error) {
      showToast(`Синк не удался: ${error.message || error}`, 5000);
    } finally {
      setBusy(false);
    }
  }

  // ----------------------------- события -----------------------------

  function bindEvents() {
    $("#login-form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const password = $("#password").value;
      const button = $("#login-button");
      const errorElement = $("#login-error");

      if (!password) {
        errorElement.textContent = "Введите пароль";
        return;
      }

      button.disabled = true;
      errorElement.textContent = "";

      try {
        const data = await apiWithPassword(password);
        state.token = data.token;
        localStorage.setItem(TOKEN_KEY, data.token);
        $("#password").value = "";
        showAdmin();
        await loadAll();
      } catch (error) {
        errorElement.textContent = error.message || String(error);
      } finally {
        button.disabled = false;
      }
    });

    $("#logout-button")?.addEventListener("click", () => logout());

    $("#prev-week")?.addEventListener("click", async () => {
      state.weekStart = addDays(state.weekStart, -7);
      renderWeekLabel();
      await loadLessons();
    });

    $("#next-week")?.addEventListener("click", async () => {
      state.weekStart = addDays(state.weekStart, 7);
      renderWeekLabel();
      await loadLessons();
    });

    $("#group-filter")?.addEventListener("change", async (event) => {
      state.groupFilter = event.target.value;
      await loadLessons();
    });

    $("#add-button")?.addEventListener("click", () => openModal());
    $("#cancel-modal")?.addEventListener("click", closeModal);
    $("#lesson-form")?.addEventListener("submit", saveLesson);
    $("#sync-button")?.addEventListener("click", syncNow);

    $("#lessons-root")?.addEventListener("click", (event) => {
      const editButton = event.target.closest("[data-edit-id]");
      if (editButton) {
        const lesson = state.lessons.find((item) => item.id === editButton.dataset.editId);
        if (lesson) openModal(lesson);
        return;
      }

      const deleteButton = event.target.closest("[data-delete-id]");
      if (deleteButton) deleteLesson(deleteButton.dataset.deleteId);
    });

    $("#modal")?.addEventListener("click", (event) => {
      if (event.target === $("#modal")) closeModal();
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !$("#modal").hidden) closeModal();
    });
  }

  async function apiWithPassword(password) {
    const { data, error } = await state.supabase.functions.invoke("admin-action", {
      body: { action: "login", password },
    });

    if (error) {
      let message = error.message || "Ошибка входа";
      try {
        const parsed = await error.context?.json?.();
        if (parsed?.error) message = parsed.error;
      } catch {
        // ignore
      }
      throw new Error(message);
    }

    if (!data?.ok) throw new Error(data?.error || "Неверный пароль");
    return data;
  }

  async function checkSession() {
    if (!state.token) {
      showLogin();
      return;
    }

    try {
      const data = await api("check");
      if (!data.valid) {
        logout("Сессия истекла. Войдите заново.");
        return;
      }
      showAdmin();
      await loadAll();
    } catch (error) {
      logout(error.message || "Войдите заново.");
    }
  }

  // ----------------------------- старт -----------------------------

  async function init() {
    const savedTheme = localStorage.getItem("kitis.theme");
    document.documentElement.dataset.theme = savedTheme === "light" ? "light" : "dark";

    if (
      !CFG.SUPABASE_URL ||
      !CFG.SUPABASE_ANON_KEY ||
      CFG.SUPABASE_URL.includes("YOUR_PROJECT_REF") ||
      CFG.SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_ANON_KEY") ||
      !window.supabase?.createClient
    ) {
      showLogin("Сначала заполните config.js (Supabase URL и anon key).");
      return;
    }

    state.supabase = window.supabase.createClient(
      CFG.SUPABASE_URL,
      CFG.SUPABASE_ANON_KEY,
    );

    bindEvents();
    await checkSession();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
