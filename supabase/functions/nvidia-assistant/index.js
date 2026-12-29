const NVIDIA_CHAT_COMPLETIONS_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const MAX_MESSAGE_LENGTH = 1500;
const ALLOWED_PRODUCTION_ORIGIN = "https://galaxy1364.github.io";

function isAllowedOrigin(origin) {
  if (!origin) return true;
  return origin === ALLOWED_PRODUCTION_ORIGIN ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

function responseHeaders(origin) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  });
  if (origin && isAllowedOrigin(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type");
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  }
  return headers;
}

function jsonResponse(status, payload, origin) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: responseHeaders(origin),
  });
}

function hasObviousPatientIdentifier(message) {
  const ascii = message.replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660));
  return /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(ascii) ||
    /(?:\+?98|0)9\d{9}/.test(ascii) ||
    /(?:^|\D)\d{10}(?:\D|$)/.test(ascii);
}

function getConfiguration(env) {
  const supabaseUrl = String(env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  const supabaseAnonKey = String(env.get("SUPABASE_ANON_KEY") || "");
  const nvidiaApiKey = String(env.get("NVIDIA_API_KEY") || "");
  const model = String(env.get("NVIDIA_MODEL_ID") || "").trim();
  if (!supabaseUrl || !supabaseAnonKey || !nvidiaApiKey || !model) return null;

  try {
    const parsedUrl = new URL(supabaseUrl);
    if (parsedUrl.protocol !== "https:" &&
        !(parsedUrl.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsedUrl.hostname))) {
      return null;
    }
  } catch {
    return null;
  }
  return { supabaseUrl, supabaseAnonKey, nvidiaApiKey, model };
}

export function createNvidiaAssistantHandler({
  env = globalThis.Deno?.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  return async request => {
    const origin = request.headers.get("Origin") || "";
    if (!isAllowedOrigin(origin)) {
      return jsonResponse(403, { error: "این مبدأ اجازهٔ دسترسی ندارد." }, "");
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: responseHeaders(origin) });
    }
    if (request.method !== "POST") {
      return jsonResponse(405, { error: "فقط درخواست POST پذیرفته می‌شود." }, origin);
    }
    if (!env || typeof fetchImpl !== "function") {
      return jsonResponse(503, { error: "سرویس دستیار پیکربندی نشده است." }, origin);
    }

    const config = getConfiguration(env);
    if (!config) {
      return jsonResponse(503, { error: "تنظیمات امن Supabase یا NVIDIA کامل نیست." }, origin);
    }

    const authorization = request.headers.get("Authorization") || "";
    if (!/^Bearer \S+$/.test(authorization)) {
      return jsonResponse(401, { error: "برای استفاده از دستیار وارد حساب شوید." }, origin);
    }

    const declaredLength = Number(request.headers.get("Content-Length") || 0);
    if (declaredLength > 10_000) {
      return jsonResponse(413, { error: "درخواست بیش از اندازه بزرگ است." }, origin);
    }

    let rawBody;
    try {
      rawBody = await request.text();
    } catch {
      return jsonResponse(400, { error: "متن درخواست خوانده نشد." }, origin);
    }
    if (rawBody.length > 10_000) {
      return jsonResponse(413, { error: "درخواست بیش از اندازه بزرگ است." }, origin);
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return jsonResponse(400, { error: "بدنهٔ درخواست JSON معتبر نیست." }, origin);
    }
    const message = typeof payload?.message === "string" ? payload.message.trim() : "";
    if (!message || message.length > MAX_MESSAGE_LENGTH) {
      return jsonResponse(400, { error: "متن باید بین ۱ تا ۱۵۰۰ نویسه باشد." }, origin);
    }
    if (hasObviousPatientIdentifier(message)) {
      return jsonResponse(400, {
        error: "پیام شامل شناسهٔ احتمالی بیمار است؛ اطلاعات بیمار را حذف کنید و دوباره بپرسید.",
      }, origin);
    }

    try {
      const authResponse = await fetchImpl(`${config.supabaseUrl}/auth/v1/user`, {
        headers: {
          apikey: config.supabaseAnonKey,
          Authorization: authorization,
        },
      });
      if (!authResponse.ok) {
        return jsonResponse(401, { error: "نشست معتبر نیست؛ دوباره وارد شوید." }, origin);
      }

      const user = await authResponse.json();
      if (!user?.id) {
        return jsonResponse(401, { error: "نشست معتبر نیست؛ دوباره وارد شوید." }, origin);
      }

      const quotaResponse = await fetchImpl(
        `${config.supabaseUrl}/rest/v1/rpc/consume_nvidia_assistant_quota`,
        {
          method: "POST",
          headers: {
            apikey: config.supabaseAnonKey,
            Authorization: authorization,
            "Content-Type": "application/json",
          },
          body: "{}",
        },
      );
      if (!quotaResponse.ok) {
        return jsonResponse(503, { error: "سهمیهٔ دستیار قابل بررسی نیست." }, origin);
      }
      if (await quotaResponse.json() !== true) {
        return jsonResponse(429, { error: "سهمیهٔ روزانهٔ دستیار تمام شده یا دسترسی کلینیک ندارید." }, origin);
      }

      const modelResponse = await fetchImpl(NVIDIA_CHAT_COMPLETIONS_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.nvidiaApiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          model: config.model,
          messages: [
            {
              role: "system",
              content: "You are MinaDental's software and non-clinical clinic-workflow assistant. Answer only general questions about using clinic software and administrative workflows. Never diagnose, interpret symptoms or records, or recommend treatment or medication. Never request patient identifiers or health records. If asked for clinical advice, state that a licensed dentist must handle it. Keep answers concise and in the language used by the user.",
            },
            { role: "user", content: message },
          ],
          max_tokens: 500,
          temperature: 0.2,
          stream: false,
        }),
      });
      if (!modelResponse.ok) {
        console.error("NVIDIA API request failed with status", modelResponse.status);
        return jsonResponse(502, { error: "پاسخ NVIDIA دریافت نشد؛ بعداً دوباره تلاش کنید." }, origin);
      }

      const result = await modelResponse.json();
      const reply = result?.choices?.[0]?.message?.content;
      if (typeof reply !== "string" || !reply.trim()) {
        console.error("NVIDIA API returned an empty or invalid response");
        return jsonResponse(502, { error: "پاسخ مدل خالی یا نامعتبر بود." }, origin);
      }
      return jsonResponse(200, { reply: reply.trim(), model: config.model }, origin);
    } catch (error) {
      console.error("NVIDIA assistant request failed", error instanceof Error ? error.name : "unknown");
      return jsonResponse(502, { error: "اتصال به سرویس دستیار برقرار نشد." }, origin);
    }
  };
}

if (globalThis.Deno?.serve) {
  Deno.serve(createNvidiaAssistantHandler());
}
