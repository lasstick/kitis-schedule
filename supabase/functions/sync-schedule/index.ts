// ============================================================
// Supabase Edge Function: sync-schedule
// Живой парсер сайта http://94.72.18.202:8083/
//
// Что делает:
//   1. Загружает главную страницу (проверка доступности).
//   2. Загружает cg.htm — список групп.
//   3. Загружает cg<id>.htm для каждой группы.
//   4. Парсит таблицу пар (дни, номера пар, предмет, аудитория, преподаватель,
//      подгруппы 1/2).
//   5. Делает upsert в public.groups и public.lessons по external_hash.
//   6. Удаляет устаревшие синхронизированные пары за текущую неделю.
//   7. Пишет результат в public.sync_log.
//
// Защита: заголовок x-sync-token должен совпадать с SYNC_SECRET.
// ============================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { DOMParser } from "https://deno.land/x/deno_dom@v0.1.45/deno-dom-wasm.ts";

// ----------------------------- настройки -----------------------------

const SOURCE_URL = Deno.env.get("SOURCE_URL") ?? "http://94.72.18.202:8083/";
const SYNC_SECRET = Deno.env.get("SYNC_SECRET") ?? "";
const SYNC_MAX_GROUPS = Number(Deno.env.get("SYNC_MAX_GROUPS") ?? "0");
const SYNC_CONCURRENCY = Math.max(1, Number(Deno.env.get("SYNC_CONCURRENCY") ?? "6"));
const RETENTION_DAYS = Number(Deno.env.get("RETENTION_DAYS") ?? "30");
const FETCH_TIMEOUT_MS = 20_000;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-sync-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// ----------------------------- типы -----------------------------

type LessonType = "lecture" | "seminar" | "lab" | "exam" | "other";
type Subgroup = "all" | "1" | "2";

interface SourceGroup {
  name: string;
  external_id: string;
}

interface ParsedLesson {
  date: string; // YYYY-MM-DD
  weekday: string; // Пн, Вт, ...
  pair: number;
  start_time: string; // HH:MM
  end_time: string; // HH:MM
  subject: string;
  teacher: string;
  room: string;
  lesson_type: LessonType;
  subgroup: Subgroup;
}

interface LessonRow extends ParsedLesson {
  group_id: string;
  external_hash: string;
  is_manual: boolean;
  is_hidden: boolean;
  updated_at: string;
}

// ----------------------------- расписание звонков -----------------------------
// Время взято с картинки http://94.72.18.202:8083/images/bell_shedule.png
// Если сайт поменяет звонки — поправьте эти две таблицы.

const MONDAY_TIMES: Record<number, [string, string]> = {
  1: ["08:30", "09:00"], // Разговоры о важном / кураторский час
  2: ["09:10", "10:30"],
  3: ["10:40", "12:00"],
  4: ["12:20", "13:40"],
  5: ["13:50", "15:10"],
  6: ["16:00", "17:20"],
  7: ["17:30", "18:50"],
};

const MAIN_TIMES: Record<number, [string, string]> = {
  1: ["08:30", "10:00"],
  2: ["10:10", "11:40"],
  3: ["12:10", "13:40"],
  4: ["13:50", "15:20"],
  5: ["15:30", "17:00"],
  6: ["17:10", "18:40"],
  7: ["18:50", "20:20"], // на картинке 7-й пары нет, оставлен запас
};

function getTimes(weekday: string, pair: number): [string, string] | null {
  if (weekday === "Пн") return MONDAY_TIMES[pair] ?? MAIN_TIMES[pair] ?? null;
  return MAIN_TIMES[pair] ?? null;
}

// ----------------------------- утилиты -----------------------------

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" },
  });
}

function norm(value: string | null | undefined): string {
  return (value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

function chunk<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

async function sha256Hex(input: string): Promise<string> {
  const buffer = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// ----------------------------- windows-1251 / utf-8 -----------------------------

// Таблица для 0x80–0xFF. Нужна, если в окружении нет ICU-декодера.
const CP1251_TABLE =
  "ЂЃ‚ѓ„…†‡€‰Љ‹ЊЌЋЏ" +
  "ђ‘’“”•–—\u0098™љ›њќћџ" +
  "\u00a0ЎўЈ¤Ґ¦§Ё©Є«¬\u00ad®Ї" +
  "°±Ііґµ¶·ё№є»јЅѕї" +
  "АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ" +
  "абвгдежзийклмнопрстуфхцчшщъыьэюя";

function decodeCp1251(bytes: Uint8Array): string {
  try {
    // В Supabase/Deno обычно поддерживается.
    return new TextDecoder("windows-1251").decode(bytes);
  } catch {
    let out = "";
    for (const byte of bytes) {
      if (byte < 0x80) {
        out += String.fromCharCode(byte);
      } else {
        const index = byte - 0x80;
        out += CP1251_TABLE[index] ?? "?";
      }
    }
    return out;
  }
}

function decodeHtml(bytes: Uint8Array, contentType = ""): string {
  const header = contentType.toLowerCase();
  if (header.includes("windows-1251") || header.includes("cp1251")) {
    return decodeCp1251(bytes);
  }

  // Сначала пробуем UTF-8: сайт мог переключиться с cp1251 на UTF-8.
  try {
    const utf8 = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const metaCharset = utf8.match(/charset\s*=\s*["']?\s*([\w-]+)/i)?.[1]?.toLowerCase() ?? "";
    if (metaCharset.includes("1251")) return decodeCp1251(bytes);
    return utf8;
  } catch {
    // Байт-последовательность не является валидным UTF-8 — это cp1251.
    return decodeCp1251(bytes);
  }
}

// ----------------------------- загрузка -----------------------------

async function fetchHtml(url: string): Promise<string> {
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        headers: {
          "User-Agent": "KITIS-Schedule-Sync/1.0 (PWA schedule sync)",
          "Accept": "text/html,application/xhtml+xml",
          "Accept-Language": "ru,en;q=0.8",
        },
        redirect: "follow",
        signal: controller.signal,
      });

      if (!response.ok) throw new Error(`HTTP ${response.status} для ${url}`);
      const buffer = await response.arrayBuffer();
      return decodeHtml(new Uint8Array(buffer), response.headers.get("content-type") ?? "");
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(
    `Не удалось загрузить ${url}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

// ----------------------------- парсинг списка групп -----------------------------

function parseGroups(html: string): SourceGroup[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  if (!doc) throw new Error("Не удалось разобрать HTML списка групп");

  const anchors = Array.from(doc.querySelectorAll("table.inf a.z0"));
  const groups: SourceGroup[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();

  for (const anchor of anchors) {
    const href = anchor.getAttribute("href") ?? "";
    const name = norm(anchor.textContent);
    const match = href.match(/([^/]+)\.htm/i);
    if (!match || !name) continue;

    const externalId = match[1];
    if (seenIds.has(externalId) || seenNames.has(name)) continue;

    seenIds.add(externalId);
    seenNames.add(name);
    groups.push({ name, external_id: externalId });
  }

  return groups;
}

// ----------------------------- парсинг страницы группы -----------------------------

function inferLessonType(subject: string): LessonType {
  const value = subject.toLowerCase();
  if (value.includes("экзамен") || value.includes("зачёт") || value.includes("зачет")) {
    return "exam";
  }
  if (value.includes("лаборатор") || value.includes("(лаб")) return "lab";
  if (value.includes("лекц") || value.includes("(л)")) return "lecture";
  if (
    value.includes("практик") ||
    value.includes("семинар") ||
    value.includes("(пр)")
  ) {
    return "seminar";
  }
  return "other";
}

function parseSchedule(html: string): { dates: string[]; lessons: ParsedLesson[] } {
  const doc = new DOMParser().parseFromString(html, "text/html");
  if (!doc) throw new Error("Не удалось разобрать HTML страницы группы");

  const table = doc.querySelector("table.inf");
  if (!table) throw new Error("На странице группы не найдена table.inf");

  const rows = Array.from(table.querySelectorAll("tr"));
  const dates = new Set<string>();
  const lessons: ParsedLesson[] = [];

  let currentDate: string | null = null;
  let currentWeekday = "";

  for (const row of rows) {
    const cells = Array.from(row.querySelectorAll("td"));
    if (cells.length === 0) continue;

    const firstText = norm(cells[0].textContent);
    const dateMatch = firstText.match(/(\d{2})\.(\d{2})\.(\d{4})/);

    let pairCell: { textContent: string | null } | null = null;
    let lessonCells: Array<{
      getAttribute(name: string): string | null;
      querySelector(selector: string): { textContent: string | null } | null;
    }> = [];

    if (dateMatch) {
      currentDate = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;
      currentWeekday =
        (firstText.match(/(Пн|Вт|Ср|Чт|Пт|Сб|Вс)/) ?? [])[1] ?? weekdayFromIso(currentDate);
      dates.add(currentDate);

      // Строка дня: [дата][пара][урок...]
      pairCell = cells[1] ?? null;
      lessonCells = cells.slice(2);
    } else {
      if (!currentDate) continue;
      // Обычная строка: [пара][урок...]
      pairCell = cells[0] ?? null;
      lessonCells = cells.slice(1);
    }

    const pair = Number.parseInt(norm(pairCell?.textContent ?? ""), 10);
    if (!Number.isFinite(pair) || pair < 1) continue;

    const times = getTimes(currentWeekday, pair);
    if (!times) continue;

    let slot = 0;
    for (const cell of lessonCells) {
      const colspan = Math.max(1, Number.parseInt(cell.getAttribute("colspan") ?? "1", 10) || 1);
      const classes = (cell.getAttribute("class") ?? "").split(/\s+/);
      const isLessonCell = classes.includes("ur");

      if (isLessonCell) {
        const subjectElement = cell.querySelector("a.z1");
        const subject = norm(subjectElement?.textContent ?? "");

        if (subject) {
          const room = norm(cell.querySelector("a.z2")?.textContent ?? "");
          const teacher = norm(cell.querySelector("a.z3")?.textContent ?? "");
          const subgroup: Subgroup = colspan >= 2 ? "all" : (String(slot + 1) as Subgroup);

          lessons.push({
            date: currentDate,
            weekday: currentWeekday,
            pair,
            start_time: times[0],
            end_time: times[1],
            subject,
            teacher,
            room,
            lesson_type: inferLessonType(subject),
            subgroup,
          });
        }
      }

      slot += colspan;
      if (slot >= 2) break;
    }
  }

  return { dates: Array.from(dates), lessons };
}

function weekdayFromIso(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"][date.getUTCDay()] ?? "";
}

// ----------------------------- Supabase -----------------------------

async function upsertGroups(
  supabase: ReturnType<typeof createClient>,
  groups: SourceGroup[],
): Promise<Array<{ id: string; name: string; external_id: string }>> {
  const { data, error } = await supabase
    .from("groups")
    .upsert(
      groups.map((group) => ({ name: group.name, external_id: group.external_id })),
      { onConflict: "external_id" },
    )
    .select("id,name,external_id");

  if (error) throw new Error(`Не удалось сохранить группы: ${error.message}`);
  if (!data?.length) throw new Error("Supabase не вернул сохранённые группы");
  return data as Array<{ id: string; name: string; external_id: string }>;
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  callback: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;

  async function worker() {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await callback(items[index]);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker()),
  );

  return results;
}

// ----------------------------- основной сценарий -----------------------------

interface SyncResult {
  groups: number;
  groups_failed: number;
  lessons: number;
  skipped_manual: number;
  deleted_stale: number;
  source_updated: string | null;
  duration_ms: number;
}

async function runSync(
  supabase: ReturnType<typeof createClient>,
): Promise<SyncResult> {
  const startedAt = new Date();
  const { data: logRow, error: logError } = await supabase
    .from("sync_log")
    .insert({
      started_at: startedAt.toISOString(),
      status: "running",
      message: "Синхронизация запущена",
      lessons_upserted: 0,
    })
    .select("id")
    .single();

  if (logError) {
    throw new Error(
      `Не удалось создать запись в sync_log (выполнена ли миграция?): ${logError.message}`,
    );
  }

  const logId = logRow.id as number;

  try {
    // 1. Главная страница — проверяем доступность источника.
    await fetchHtml(SOURCE_URL);

    // 2. Список групп.
    const groupsUrl = new URL("cg.htm", SOURCE_URL).href;
    const groupsHtml = await fetchHtml(groupsUrl);
    const sourceGroups = parseGroups(groupsHtml);

    if (sourceGroups.length === 0) {
      throw new Error("На странице cg.htm не найдено ни одной группы");
    }

    const groupsToSync =
      SYNC_MAX_GROUPS > 0 ? sourceGroups.slice(0, SYNC_MAX_GROUPS) : sourceGroups;

    const savedGroups = await upsertGroups(supabase, groupsToSync);
    const groupByExternalId = new Map(
      savedGroups.map((group) => [group.external_id, group]),
    );

    // 3. Страницы групп (с ограничением параллельности).
    const groupPages = await mapLimit(groupsToSync, SYNC_CONCURRENCY, async (group) => {
      const pageUrl = new URL(`${group.external_id}.htm`, groupsUrl).href;
      try {
        const html = await fetchHtml(pageUrl);
        const parsed = parseSchedule(html);
        return { group, parsed, error: null as string | null };
      } catch (error) {
        return {
          group,
          parsed: null,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    });

    const successful = groupPages.filter(
      (page) => page.parsed !== null,
    ) as Array<{
      group: SourceGroup;
      parsed: { dates: string[]; lessons: ParsedLesson[] };
      error: string | null;
    }>;
    const failed = groupPages.filter((page) => page.parsed === null);

    if (successful.length === 0) {
      throw new Error(
        `Не удалось загрузить ни одну группу. Первая ошибка: ${failed[0]?.error ?? "неизвестно"}`,
      );
    }

    const allDates = Array.from(
      new Set(successful.flatMap((page) => page.parsed.dates)),
    ).sort();

    if (allDates.length === 0) {
      throw new Error(
        "Страницы групп загрузились, но в них не найдено ни одной даты. Возможно, изменилась вёрстка источника.",
      );
    }

    const groupIds = successful
      .map((page) => groupByExternalId.get(page.group.external_id)?.id)
      .filter((id): id is string => Boolean(id));

    if (groupIds.length === 0) {
      throw new Error("Не удалось сопоставить группы из источника с записями в базе");
    }

    // PostgREST отдаёт максимум 1000 строк за запрос, поэтому читаем страницами.
    const PAGE_SIZE = 1000;

    // 4. Ручные правки: их слоты синк не трогает. Читаем страницами.
    const manualRows: Array<{ group_id: string; date: string; start_time: string }> = [];

    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await supabase
        .from("lessons")
        .select("group_id,date,start_time")
        .in("group_id", groupIds)
        .in("date", allDates)
        .or("is_manual.eq.true,is_hidden.eq.true")
        .order("id")
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) {
        throw new Error(`Не удалось прочитать ручные правки: ${error.message}`);
      }

      const page = data ?? [];
      manualRows.push(...page);
      if (page.length < PAGE_SIZE) break;
    }

    const manualSlots = new Set(
      manualRows.map((row) => slotKey(row.group_id, row.date, row.start_time)),
    );

    // 5. Формируем строки для upsert.
    const rows: LessonRow[] = [];
    let skippedManual = 0;

    for (const page of successful) {
      const savedGroup = groupByExternalId.get(page.group.external_id);
      if (!savedGroup) continue;

      for (const lesson of page.parsed.lessons) {
        if (manualSlots.has(slotKey(savedGroup.id, lesson.date, lesson.start_time))) {
          skippedManual++;
          continue;
        }

        const externalHash = await sha256Hex(
          [
            savedGroup.id,
            lesson.date,
            lesson.start_time,
            lesson.subject,
            lesson.room,
            lesson.subgroup,
          ].join("|"),
        );

        rows.push({
          group_id: savedGroup.id,
          date: lesson.date,
          start_time: lesson.start_time,
          end_time: lesson.end_time,
          subject: lesson.subject,
          teacher: lesson.teacher,
          room: lesson.room,
          lesson_type: lesson.lesson_type,
          subgroup: lesson.subgroup,
          external_hash: externalHash,
          is_manual: false,
          is_hidden: false,
          updated_at: new Date().toISOString(),
        });
      }
    }

    // 6. Upsert батчами.
    for (const batch of chunk(rows, 200)) {
      const { error } = await supabase
        .from("lessons")
        .upsert(batch, { onConflict: "external_hash" });
      if (error) throw new Error(`Не удалось сохранить пары: ${error.message}`);
    }

    // 7. Удаляем устаревшие синхронизированные пары за загруженные даты.
    // PostgREST отдаёт максимум 1000 строк за запрос, поэтому читаем страницами.
    const newHashes = new Set(rows.map((row) => row.external_hash));
    const existingRows: Array<{
      id: string;
      external_hash: string;
      is_manual: boolean;
      is_hidden: boolean;
    }> = [];

    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await supabase
        .from("lessons")
        .select("id,external_hash,is_manual,is_hidden")
        .in("group_id", groupIds)
        .in("date", allDates)
        .order("id")
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) {
        throw new Error(`Не удалось прочитать старые пары: ${error.message}`);
      }

      const page = data ?? [];
      existingRows.push(...page);
      if (page.length < PAGE_SIZE) break;
    }

    const staleIds = existingRows
      .filter((row) => !row.is_manual && !row.is_hidden && !newHashes.has(row.external_hash))
      .map((row) => row.id);

    let deletedStale = 0;
    for (const idBatch of chunk(staleIds, 100)) {
      const { error } = await supabase.from("lessons").delete().in("id", idBatch);
      if (error) throw new Error(`Не удалось удалить устаревшие пары: ${error.message}`);
      deletedStale += idBatch.length;
    }

    // 8. Чистим совсем старые синхронизированные пары.
    if (RETENTION_DAYS > 0) {
      const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000)
        .toISOString()
        .slice(0, 10);
      await supabase
        .from("lessons")
        .delete()
        .lt("date", cutoff)
        .eq("is_manual", false);
    }

    // 9. Лог.
    const sourceUpdatedMatch = groupsHtml.match(/Обновлено:\s*([^<]+)/i);
    const sourceUpdated = sourceUpdatedMatch ? norm(sourceUpdatedMatch[1]) : null;
    const finishedAt = new Date();

    const message = [
      `Групп: ${successful.length}${failed.length ? ` (ошибок: ${failed.length})` : ""}`,
      `пар: ${rows.length}`,
      `ручных слотов пропущено: ${skippedManual}`,
      `удалено устаревших: ${deletedStale}`,
      sourceUpdated ? `сайт обновлён: ${sourceUpdated}` : null,
    ]
      .filter(Boolean)
      .join("; ");

    await supabase
      .from("sync_log")
      .update({
        finished_at: finishedAt.toISOString(),
        status: "ok",
        message,
        lessons_upserted: rows.length,
      })
      .eq("id", logId);

    return {
      groups: successful.length,
      groups_failed: failed.length,
      lessons: rows.length,
      skipped_manual: skippedManual,
      deleted_stale: deletedStale,
      source_updated: sourceUpdated,
      duration_ms: finishedAt.getTime() - startedAt.getTime(),
    };
  } catch (error) {
    const finishedAt = new Date();
    const message = error instanceof Error ? error.message : String(error);

    await supabase
      .from("sync_log")
      .update({
        finished_at: finishedAt.toISOString(),
        status: "error",
        message,
        lessons_upserted: 0,
      })
      .eq("id", logId);

    throw error;
  }
}

function slotKey(groupId: string, date: string, startTime: string): string {
  return `${groupId}|${date}|${startTime}`;
}

// ----------------------------- HTTP-обработчик -----------------------------

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);

  if (!SYNC_SECRET) {
    return json({ ok: false, error: "SYNC_SECRET не задан в секретах функции" }, 500);
  }

  const token = request.headers.get("x-sync-token") ?? "";
  if (!safeEqual(token, SYNC_SECRET)) {
    return json({ ok: false, error: "Unauthorized" }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !serviceRoleKey) {
    return json(
      { ok: false, error: "Не заданы SUPABASE_URL или SUPABASE_SERVICE_ROLE_KEY" },
      500,
    );
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const result = await runSync(supabase);
    return json({ ok: true, ...result });
  } catch (error) {
    return json(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      500,
    );
  }
});
