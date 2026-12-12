// Edge Function: create-booking
// 1) يتحقق من CAPTCHA (Cloudflare Turnstile) من جهة الخادم
// 2) لو التحقق نجح، ينفّذ public.create_booking بصلاحية الخادم (service_role)
// المفاتيح السرية بتتقرا من Secrets في Supabase ومش موجودة في أي ملف على GitHub:
//   TURNSTILE_SECRET_KEY  (من Cloudflare)
//   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY  (بيوفرهم Supabase تلقائيًا)
//   ALLOWED_ORIGINS (اختياري) مثال: https://lolo651.github.io,https://www.example.com

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const TURNSTILE_SECRET = Deno.env.get("TURNSTILE_SECRET_KEY") ?? "";
const ALLOWED = (Deno.env.get("ALLOWED_ORIGINS") ?? "https://lolo651.github.io")
  .split(",").map((s) => s.trim()).filter(Boolean);

// الدومينات المسموح إن الـ CAPTCHA يكون اتحل عليها (من نفس قائمة ALLOWED_ORIGINS)
const ALLOWED_HOSTS = ALLOWED.map((o) => { try { return new URL(o).hostname; } catch { return ""; } }).filter(Boolean);

function cors(origin: string | null) {
  const ok = origin && ALLOWED.includes(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin! : ALLOWED[0],
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function json(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(origin), "Content-Type": "application/json; charset=utf-8" },
  });
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isInteger(Number(v)) ? Number(v) : NaN);

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405, origin);
  if (!origin || !ALLOWED.includes(origin)) return json({ error: "origin not allowed" }, 403, origin);
  if (!TURNSTILE_SECRET || !SERVICE_KEY) return json({ error: "booking disabled" }, 503, origin);

  let b: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > 5000) return json({ error: "too large" }, 413, origin);
    b = JSON.parse(raw);
  } catch {
    return json({ error: "invalid request" }, 400, origin);
  }

  // honeypot
  if (str(b.website, 200) !== "") return json({ error: "invalid request" }, 400, origin);

  const ip = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();

  // ---- CAPTCHA verification (server side) ----
  const captcha = str(b.captcha, 2048);
  if (!captcha) return json({ error: "captcha required" }, 400, origin);
  const form = new FormData();
  form.append("secret", TURNSTILE_SECRET);
  form.append("response", captcha);
  if (ip) form.append("remoteip", ip);
  form.append("idempotency_key", crypto.randomUUID());
  let verified = false;
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    const v = await r.json();
    verified = v.success === true && (!v.action || v.action === "booking") &&
      (ALLOWED_HOSTS.length === 0 || ALLOWED_HOSTS.includes(String(v.hostname ?? "")));
  } catch {
    return json({ error: "captcha unavailable" }, 503, origin);
  }
  if (!verified) return json({ error: "captcha failed" }, 400, origin);

  const specialty = num(b.specialty_id), doctor = num(b.doctor_id);
  if (Number.isNaN(specialty) || Number.isNaN(doctor)) return json({ error: "invalid request" }, 400, origin);
  const date = str(b.date, 10);
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ error: "invalid date" }, 400, origin);

  // ---- create booking with server privileges ----
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/create_booking`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
    body: JSON.stringify({
      p_client: ip || "unknown",
      p_name: str(b.name, 120),
      p_phone: str(b.phone, 30),
      p_specialty_id: specialty,
      p_doctor_id: doctor,
      p_date: date || null,
      p_time: str(b.time, 60),
      p_notes: str(b.notes, 1000),
    }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    const m = String((out as { message?: string }).message ?? "");
    const known = ["invalid name", "invalid phone", "invalid date", "invalid doctor", "invalid specialty", "duplicate booking", "too many bookings", "busy", "too long"]
      .find((k) => m.includes(k));
    return json({ error: known ?? "booking failed" }, known ? 400 : 500, origin);
  }
  return json({ id: out }, 200, origin);
});
