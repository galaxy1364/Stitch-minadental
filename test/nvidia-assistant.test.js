import test from "node:test";
import assert from "node:assert/strict";
import { createNvidiaAssistantHandler } from "../supabase/functions/nvidia-assistant/index.js";

const origin = "https://galaxy1364.github.io";
const config = new Map([
  ["SUPABASE_URL", "https://project.supabase.co"],
  ["SUPABASE_ANON_KEY", "public-key"],
  ["NVIDIA_API_KEY", "server-secret"],
  ["NVIDIA_MODEL_ID", "enabled-model"],
]);
const env = { get: key => config.get(key) };

function request(body, options = {}) {
  return new Request("https://project.supabase.co/functions/v1/nvidia-assistant", {
    method: options.method || "POST",
    headers: {
      Origin: options.origin || origin,
      ...(options.token === false ? {} : { Authorization: `Bearer ${options.token || "user-token"}` }),
      ...(options.headers || {}),
    },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

function mockFetch({ userResponse, quotaResponse, modelResponse } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/auth/v1/user")) {
      return userResponse || Response.json({ id: "user-1" });
    }
    if (String(url).endsWith("/rpc/consume_nvidia_assistant_quota")) {
      return quotaResponse || Response.json(true);
    }
    if (String(url) === "https://integrate.api.nvidia.com/v1/chat/completions") {
      return modelResponse || Response.json({
        choices: [{ message: { content: "پاسخ عمومی" } }],
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  return { calls, fetchImpl };
}

test("assistant authenticates, checks quota, and proxies to the fixed NVIDIA endpoint", async () => {
  const { calls, fetchImpl } = mockFetch();
  const handler = createNvidiaAssistantHandler({ env, fetchImpl });

  const response = await handler(request({
    message: "چطور نوبت ثبت کنم؟",
    patient: { name: "Synthetic Example", record: "must-not-be-forwarded" },
  }));
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.reply, "پاسخ عمومی");
  assert.equal(calls.length, 3);
  assert.equal(calls[0].options.headers.Authorization, "Bearer user-token");
  assert.equal(calls[1].options.headers.Authorization, "Bearer user-token");
  assert.equal(calls[2].options.headers.Authorization, "Bearer server-secret");
  assert.equal(JSON.parse(calls[2].options.body).model, "enabled-model");
  const messages = JSON.parse(calls[2].options.body).messages;
  assert.equal(messages.length, 2);
  assert.equal(messages[1].content, "چطور نوبت ثبت کنم؟");
  assert.doesNotMatch(JSON.stringify(messages), /Synthetic Example|must-not-be-forwarded/);
});

test("assistant requires an authenticated user and never reaches NVIDIA for anonymous calls", async () => {
  const { calls, fetchImpl } = mockFetch();
  const handler = createNvidiaAssistantHandler({ env, fetchImpl });

  const response = await handler(request({ message: "راهنمای عمومی" }, { token: false }));

  assert.equal(response.status, 401);
  assert.equal(calls.length, 0);
});

test("assistant rejects unapproved origins", async () => {
  const { calls, fetchImpl } = mockFetch();
  const handler = createNvidiaAssistantHandler({ env, fetchImpl });

  const response = await handler(request({ message: "راهنمای عمومی" }, { origin: "https://attacker.example" }));

  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
});

test("assistant rejects obvious patient identifiers before any provider request", async () => {
  const { calls, fetchImpl } = mockFetch();
  const handler = createNvidiaAssistantHandler({ env, fetchImpl });

  const response = await handler(request({ message: "شماره بیمار ۰۹۱۲۳۴۵۶۷۸۹" }));

  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
});

test("assistant rejects patient email and national-ID patterns before provider access", async () => {
  const { calls, fetchImpl } = mockFetch();
  const handler = createNvidiaAssistantHandler({ env, fetchImpl });

  const emailResponse = await handler(request({ message: "پیام به patient@example.test بفرست" }));
  const idResponse = await handler(request({ message: "کد ملی ۱۲۳۴۵۶۷۸۹۰" }));

  assert.equal(emailResponse.status, 400);
  assert.equal(idResponse.status, 400);
  assert.equal(calls.length, 0);
});

test("assistant enforces daily quota before contacting NVIDIA", async () => {
  const { calls, fetchImpl } = mockFetch({ quotaResponse: Response.json(false) });
  const handler = createNvidiaAssistantHandler({ env, fetchImpl });

  const response = await handler(request({ message: "راهنمای عمومی" }));

  assert.equal(response.status, 429);
  assert.equal(calls.length, 2);
});

test("assistant hides provider error payloads from the browser", async () => {
  const { calls, fetchImpl } = mockFetch({
    modelResponse: Response.json({ error: "provider internal details" }, { status: 500 }),
  });
  const handler = createNvidiaAssistantHandler({ env, fetchImpl });

  const response = await handler(request({ message: "راهنمای عمومی" }));
  const body = await response.text();

  assert.equal(response.status, 502);
  assert.doesNotMatch(body, /provider internal details|server-secret/);
  assert.equal(calls.length, 3);
});

test("assistant reports missing server secrets without making network calls", async () => {
  const { calls, fetchImpl } = mockFetch();
  const incompleteEnv = { get: key => key === "SUPABASE_URL" ? config.get(key) : undefined };
  const handler = createNvidiaAssistantHandler({ env: incompleteEnv, fetchImpl });

  const response = await handler(request({ message: "راهنمای عمومی" }));

  assert.equal(response.status, 503);
  assert.equal(calls.length, 0);
});

test("assistant handles CORS preflight without calling upstream services", async () => {
  const { calls, fetchImpl } = mockFetch();
  const handler = createNvidiaAssistantHandler({ env, fetchImpl });

  const response = await handler(request(undefined, { method: "OPTIONS" }));

  assert.equal(response.status, 204);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), origin);
  assert.equal(calls.length, 0);
});
