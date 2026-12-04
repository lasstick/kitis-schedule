// ============================================================
// Supabase Edge Function: admin-action
// Админка: вход по паролю, список/создание/редактирование/удаление пар,
// ручной запуск синхронизации.
//
// Переменные окружения:
//   ADMIN_PASSWORD      — пароль администратора (обязательно)
//   ADMIN_TOKEN_SECRET  — секрет для подписи токена (рекомендуется)
//   SYNC_SECRET         — чтобы админка могла вызвать sync-schedule
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY — Supabase дает их сам
// ============================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const ADMIN_PASSWORD = Deno.env.get("ADMIN_PASSWORD") ?? "";
const ADMIN_TOKEN_SECRET =
  Deno.env.get("ADMIN_TOKEN_SECRET") ??
  (ADMIN_PASSWORD ? `${ADMIN_PASSWORD}|${Deno.env.get("SYNC_SECRET") ?? ""}` : "");
const SYNC_SECRET = Deno.env.get("SYNC_SECRET") ?? "";
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 часов

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type LessonType = "lecture" | "seminar" | "lab" | "exam" | "other";
type Subgroup = "all" | "1" | "2";

// ----------------------------- утилиты -----------------------------

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" },
  });
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

function b64urlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64urlDecode(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function b64urlEncodeText(value: string): string {
  return b64urlEncode(new TextEncoder().encode(value));
}

function b64urlDecodeText(value: string): string {
  return new TextDecoder().decode(b64urlDecode(value));
}

let cachedKey: CryptoKey | null = null;

async function getHmacKey(): Promise<CryptoKey> {
  if (!ADMIN_TOKEN_SECRET) throw new Error("ADMIN_TOKEN_SECRET не задан");
  if (cachedKey) return cachedKey;
  cachedKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(ADMIN_TOKEN_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  return cachedKey;
}

async function createToken(): Promise<{ token: string; expires_at: string }> {
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const body = b64urlEncodeText(JSON.stringify({ role: "admin", exp: expiresAt }));
  const signature = await crypto.subtle.sign(
    "HMAC",
    await getHmacKey(),
    new TextEncoder().encode(body),
  );
  return {
    token: `${body}.${b64urlEncode(new Uint8Array(signature))}`,
    expires_at: new Date(expiresAt).toISOString(),
  };
}

async function verifyToken(token: string): Promise<boolean> {
  if (!token) return false;
  const [body, signature] = token.split(".");
  if (!body || !signature) return false;

  try {
    const valid = await crypto.subtle.verify(
      "HMAC",
      await getHmacKey(),
      b64urlDecode(signature),
      new TextEncoder().encode(body),
    );
    if (!valid) return false;
    const payload = JSON.parse(b64urlDecodeText(body)) as { exp?: number };
    return typeof payload.exp === "number" && payload.exp > Date.now();
  } catch {
    return false;
  }
}

function normalizeTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function normalizeDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const date = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function todayIso(offsetDays = 0): string {
  const date = new Date(Date.now() + offsetDays * 86_400_000);
  return date.toISOString().slice(0, 10);
}

// ----------------------------- handlers -----------------------------

async function handleLogin(
  body: Record<string, unknown>,
  supabase: ReturnType<typeof createClient>,
): Promise<Response> {
  if (!ADMIN_PASSWORD) {
    return json({ ok: false, error: "ADMIN_PASSWORD не задан в секретах функции" }, 500);
  }

  const password = typeof body.password === "string" ? body.password : "";
  if (!safeEqual(password, ADMIN_PASSWORD)) {
    return json({ ok: false, error: "Неверный пароль" }, 401);
  }

  const token = await createToken();
  return json({ ok: true, ...token });
}

async function handleCheck(token: string): Promise<Response> {
  return json({ ok: true, valid: await verifyToken(token) });
}

async function handleGroups(
  supabase: ReturnType<typeof createClient>,
): Promise<Response> {
  const { data, error } = await supabase
    .from("groups")
    .select("id,name,external_id")
    .order("name");
  if (error) throw new Error(error.message);
  return json({ ok: true, groups: data ?? [] });
}

async function handleList(
  body: Record<string, unknown>,
  supabase: ReturnType<typeof createClient>,
): Promise<Response> {
  const from = normalizeDate(body.from) ?? todayIso(-7);
  const to = normalizeDate(body.to) ?? todayIso(30);
  const groupId = typeof body.group_id === "string" ? body.group_id : null;

  // Даже при фильтре «Все группы» неделя может содержать больше 1000 пар,
  // а PostgREST по умолчанию отдаёт не больше 1000 строк. Читаем страницами.
  const PAGE_SIZE = 1000;
  const lessons: unknown[] = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    let query = supabase
      .from("lessons")
      .select("*, groups(name)")
      .gte("date", from)
      .lte("date", to)
      .eq("is_hidden", false)
      .order("date")
      .order("start_time")
      .order("id")
      .range(offset, offset + PAGE_SIZE - 1);

    if (groupId) query = query.eq("group_id", groupId);

    const { data, error } = await query;
    if (error) throw new Error(error.message);

    const page = data ?? [];
    lessons.push(...page);
    if (page.length < PAGE_SIZE) break;
  }

  return json({ ok: true, lessons, from, to });
}

async function handleSave(
  body: Record<string, unknown>,
  supabase: ReturnType<typeof createClient>,
): Promise<Response> {
  const lesson = body.lesson as Record<string, unknown> | undefined;
  if (!lesson) return json({ ok: false, error: "Нет объекта lesson" }, 400);

  const groupId = typeof lesson.group_id === "string" ? lesson.group_id : "";
  const date = normalizeDate(lesson.date);
  const startTime = normalizeTime(lesson.start_time);
  const endTime = normalizeTime(lesson.end_time);
  const subject = typeof lesson.subject === "string" ? lesson.subject.trim() : "";
  const teacher = typeof lesson.teacher === "string" ? lesson.teacher.trim() : "";
  const room = typeof lesson.room === "string" ? lesson.room.trim() : "";
  const lessonType = (["lecture", "seminar", "lab", "exam", "other"] as const).includes(
    lesson.lesson_type as LessonType,
  )
    ? (lesson.lesson_type as LessonType)
    : "other";
  const subgroup = (["all", "1", "2"] as const).includes(lesson.subgroup as Subgroup)
    ? (lesson.subgroup as Subgroup)
    : "all";

  if (!groupId) return json({ ok: false, error: "Выберите группу" }, 400);
  if (!date) return json({ ok: false, error: "Неверная дата" }, 400);
  if (!startTime || !endTime) return json({ ok: false, error: "Неверное время" }, 400);
  if (!subject) return json({ ok: false, error: "Введите предмет" }, 400);

  const fields = {
    group_id: groupId,
    date,
    start_time: startTime,
    end_time: endTime,
    subject,
    teacher: teacher || null,
    room: room || null,
    lesson_type: lessonType,
    subgroup,
    is_manual: true,
    is_hidden: false,
    updated_at: new Date().toISOString(),
  };

  const id = typeof lesson.id === "string" ? lesson.id : "";

  // Ручная пара заменяет всю пару в этом слоте. Скрываем синхронизированный
  // вариант сразу, иначе до следующего синка в приложении будет дубль.
  const conflictFilter = supabase
    .from("lessons")
    .update({
      is_manual: true,
      is_hidden: true,
      updated_at: new Date().toISOString(),
    })
    .eq("group_id", groupId)
    .eq("date", date)
    .eq("start_time", startTime)
    .eq("is_manual", false)
    .eq("is_hidden", false);

  const { error: conflictError } = id
    ? await conflictFilter.neq("id", id)
    : await conflictFilter;
  if (conflictError) throw new Error(conflictError.message);

  if (id) {
    const { data: existing, error: existingError } = await supabase
      .from("lessons")
      .select("external_hash")
      .eq("id", id)
      .maybeSingle();
    if (existingError) throw new Error(existingError.message);

    const hash =
      typeof existing?.external_hash === "string" &&
      existing.external_hash.startsWith("manual:")
        ? existing.external_hash
        : `manual:${crypto.randomUUID()}`;

    const { data, error } = await supabase
      .from("lessons")
      .update({ ...fields, external_hash: hash })
      .eq("id", id)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return json({ ok: true, lesson: data });
  }

  const { data, error } = await supabase
    .from("lessons")
    .insert({ ...fields, external_hash: `manual:${crypto.randomUUID()}` })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return json({ ok: true, lesson: data });
}

async function handleDelete(
  body: Record<string, unknown>,
  supabase: ReturnType<typeof createClient>,
): Promise<Response> {
  const id = typeof body.id === "string" ? body.id : "";
  if (!id) return json({ ok: false, error: "Нет id пары" }, 400);

  const { data: lesson, error: readError } = await supabase
    .from("lessons")
    .select("id,is_manual,external_hash")
    .eq("id", id)
    .maybeSingle();
  if (readError) throw new Error(readError.message);
  if (!lesson) return json({ ok: false, error: "Пара не найдена" }, 404);

  // Полностью ручную пару можно удалить насовсем. Если же это была
  // синхронизированная пара (даже отредактированная), её нужно скрыть,
  // иначе следующий синк вернёт исходный вариант.
  const isPureManual =
    lesson.is_manual && String(lesson.external_hash ?? "").startsWith("manual:");

  if (isPureManual) {
    const { error } = await supabase.from("lessons").delete().eq("id", id);
    if (error) throw new Error(error.message);
    return json({ ok: true, deleted: true });
  }

  // Синхронизированную пару «удаляем» мягко, чтобы синк не вернул её обратно.
  const { error } = await supabase
    .from("lessons")
    .update({
      is_manual: true,
      is_hidden: true,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (error) throw new Error(error.message);
  return json({ ok: true, hidden: true });
}

async function handleSync(supabaseUrl: string): Promise<Response> {
  if (!SYNC_SECRET) {
    return json({ ok: false, error: "SYNC_SECRET не задан в секретах функции" }, 500);
  }

  const response = await fetch(`${supabaseUrl}/functions/v1/sync-schedule`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-sync-token": SYNC_SECRET,
    },
    body: "{}",
  });

  const text = await response.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // оставляем текст
  }

  if (!response.ok) {
    return json({ ok: false, error: `Синк вернул HTTP ${response.status}`, details: data }, 502);
  }

  return json({ ok: true, sync: data });
}

async function handleStats(
  supabase: ReturnType<typeof createClient>,
): Promise<Response> {
  const [{ data: log }, lessonsCount, groupsCount] = await Promise.all([
    supabase
      .from("sync_log")
      .select("started_at,finished_at,status,message,lessons_upserted")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from("lessons").select("id", { count: "exact", head: true }),
    supabase.from("groups").select("id", { count: "exact", head: true }),
  ]);

  return json({
    ok: true,
    last_sync: log ?? null,
    lessons: lessonsCount.count ?? 0,
    groups: groupsCount.count ?? 0,
  });
}

// ----------------------------- HTTP-обработчик -----------------------------

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json(
      { ok: false, error: "Не заданы SUPABASE_URL или SUPABASE_SERVICE_ROLE_KEY" },
      500,
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: "Некорректный JSON" }, 400);
  }

  const action = typeof body.action === "string" ? body.action : "";
  const token = typeof body.token === "string" ? body.token : "";

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    if (action === "login") return await handleLogin(body, supabase);
    if (action === "check") return await handleCheck(token);

    if (!(await verifyToken(token))) {
      return json({ ok: false, error: "Сессия истекла. Войдите заново." }, 401);
    }

    switch (action) {
      case "groups":
        return await handleGroups(supabase);
      case "list":
        return await handleList(body, supabase);
      case "save":
        return await handleSave(body, supabase);
      case "delete":
        return await handleDelete(body, supabase);
      case "sync":
        return await handleSync(supabaseUrl);
      case "stats":
        return await handleStats(supabase);
      default:
        return json({ ok: false, error: `Неизвестное действие: ${action}` }, 400);
    }
  } catch (error) {
    return json(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      500,
    );
  }
});
