// ============================================================
// Supabase Edge Function: public-sync
// Кнопка «Обновить сейчас» в настройках PWA.
// Секрет синка НЕ попадает во фронтенд: функция сама вызывает
// sync-schedule с x-sync-token. Чтобы не спамили — не чаще 1 раза в 5 минут.
//
// Переменные: SYNC_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// ============================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const SYNC_SECRET = Deno.env.get("SYNC_SECRET") ?? "";
const COOLDOWN_MS = 5 * 60 * 1000;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" },
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);

  if (!SYNC_SECRET) {
    return json({ ok: false, error: "SYNC_SECRET не задан в секретах функции" }, 500);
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
    const { data: lastLog, error: logError } = await supabase
      .from("sync_log")
      .select("started_at,status")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (logError) throw new Error(logError.message);

    if (lastLog?.started_at) {
      const age = Date.now() - new Date(lastLog.started_at).getTime();
      const isRunning = lastLog.status === "running" && age < COOLDOWN_MS;
      const isRecentOk = lastLog.status === "ok" && age < COOLDOWN_MS;

      if (isRunning || isRecentOk) {
        return json({
          ok: true,
          skipped: true,
          message: "Синхронизация была недавно. Попробуйте через несколько минут.",
          last_sync: lastLog.started_at,
        });
      }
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
      return json(
        { ok: false, error: `Синк вернул HTTP ${response.status}`, details: data },
        502,
      );
    }

    return json({ ok: true, skipped: false, sync: data });
  } catch (error) {
    return json(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      500,
    );
  }
});
