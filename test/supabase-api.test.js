import test from "node:test";
import assert from "node:assert/strict";
import {
  MinaDentalApi,
  SupabaseApiError,
  SupabaseConfigurationError,
} from "../js/supabase-api.js";

class MemoryStorage {
  values = new Map();
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, value); }
  removeItem(key) { this.values.delete(key); }
}

function response(data, status = 200) {
  return new Response(data === null ? "" : JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeApi(fetchImpl, storage = new MemoryStorage()) {
  return {
    storage,
    api: new MinaDentalApi({
      url: "https://demo.supabase.co/",
      anonKey: "public-anon-key",
      fetchImpl,
      storage,
    }),
  };
}

test("sign-in normalizes email and stores only the short-lived session", async () => {
  let request;
  const { api, storage } = makeApi(async (url, options) => {
    request = { url, options };
    return response({
      access_token: "access",
      refresh_token: "refresh",
      expires_in: 3600,
      user: { id: "staff-id", email: "staff@example.test" },
    });
  });

  const session = await api.signIn(" Staff@Example.Test ", "password");

  assert.equal(request.url, "https://demo.supabase.co/auth/v1/token?grant_type=password");
  assert.deepEqual(JSON.parse(request.options.body), {
    email: "staff@example.test",
    password: "password",
  });
  assert.equal(session.user.id, "staff-id");
  assert.equal(JSON.parse(storage.getItem("minadental.session.v1")).access_token, "access");
});

test("expired sessions refresh before a protected request", async () => {
  const storage = new MemoryStorage();
  storage.setItem("minadental.session.v1", JSON.stringify({
    access_token: "expired",
    refresh_token: "refresh",
    expires_at: 1,
    user: { id: "staff-id", email: "staff@example.test" },
  }));
  const calls = [];
  const { api } = makeApi(async (url, options) => {
    calls.push({ url, options });
    if (url.includes("grant_type=refresh_token")) {
      return response({
        access_token: "fresh",
        refresh_token: "next-refresh",
        expires_in: 3600,
        user: { id: "staff-id" },
      });
    }
    return response([]);
  }, storage);

  await api.listPatients("clinic-id");

  assert.match(calls[0].url, /grant_type=refresh_token/);
  assert.equal(calls[1].options.headers.Authorization, "Bearer fresh");
  assert.match(calls[1].url, /clinic_id=eq\.clinic-id/);
});

test("patient input is validated before sending data", async () => {
  let calls = 0;
  const { api } = makeApi(async () => {
    calls += 1;
    return response([]);
  });

  await assert.rejects(
    api.createPatient("clinic-id", { firstName: "مینا", lastName: "", phone: "0912" }),
    error => error instanceof SupabaseApiError && error.status === 400,
  );
  assert.equal(calls, 0);
});

test("valid patient creation sends only normalized clinic-scoped fields", async () => {
  const storage = new MemoryStorage();
  storage.setItem("minadental.session.v1", JSON.stringify({
    access_token: "access",
    refresh_token: "refresh",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: "staff-id" },
  }));
  let request;
  const { api } = makeApi(async (url, options) => {
    request = { url, options };
    return response([{ id: "patient-id" }]);
  }, storage);

  const patient = await api.createPatient("clinic-id", {
    firstName: "  سارا ",
    lastName: "محمدی",
    phone: "09120000000",
    allergies: "",
  });

  assert.equal(patient.id, "patient-id");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers.Authorization, "Bearer access");
  assert.deepEqual(JSON.parse(request.options.body), {
    first_name: "سارا",
    last_name: "محمدی",
    phone: "09120000000",
    birth_date: null,
    allergies: "",
    clinic_id: "clinic-id",
  });
});

test("appointment end must be later than start", async () => {
  let calls = 0;
  const { api, storage } = makeApi(async () => {
    calls += 1;
    return response([]);
  });
  storage.setItem("minadental.session.v1", JSON.stringify({
    access_token: "access",
    refresh_token: "refresh",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: "staff-id" },
  }));

  await assert.rejects(
    api.createAppointment("clinic-id", {
      patientId: "patient-id",
      providerName: "Dr Mina",
      startsAt: "2026-12-29T10:00:00",
      endsAt: "2026-12-29T09:30:00",
    }),
    error => error instanceof SupabaseApiError && error.status === 400,
  );
  assert.equal(calls, 0);
});

test("valid appointments are sent with the authenticated clinic scope", async () => {
  const storage = new MemoryStorage();
  storage.setItem("minadental.session.v1", JSON.stringify({
    access_token: "access",
    refresh_token: "refresh",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: "staff-id" },
  }));
  let request;
  const { api } = makeApi(async (url, options) => {
    request = { url, options };
    return response([{ id: "appointment-id" }]);
  }, storage);

  const appointment = await api.createAppointment("clinic-id", {
    patientId: "patient-id",
    providerName: "Dr Mina",
    startsAt: "2026-12-29T10:00:00.000Z",
    endsAt: "2026-12-29T10:30:00.000Z",
  });

  assert.equal(appointment.id, "appointment-id");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers.Authorization, "Bearer access");
  assert.deepEqual(JSON.parse(request.options.body), {
    clinic_id: "clinic-id",
    patient_id: "patient-id",
    provider_name: "Dr Mina",
    starts_at: "2026-12-29T10:00:00.000Z",
    ends_at: "2026-12-29T10:30:00.000Z",
    notes: "",
  });
});

test("patient updates stay scoped to the clinic and validate required fields", async () => {
  const storage = new MemoryStorage();
  storage.setItem("minadental.session.v1", JSON.stringify({
    access_token: "access",
    refresh_token: "refresh",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: "staff-id" },
  }));
  let request;
  const { api } = makeApi(async (url, options) => {
    request = { url, options };
    return response([{ id: "patient-id" }]);
  }, storage);

  await api.updatePatient("clinic-id", "patient-id", {
    firstName: "مینا",
    lastName: "رضایی",
    phone: "09120000000",
    allergies: "",
  });

  assert.match(request.url, /clinic_id=eq\.clinic-id/);
  assert.equal(request.options.method, "PATCH");
  assert.equal(request.options.headers.Authorization, "Bearer access");
  assert.equal(JSON.parse(request.options.body).first_name, "مینا");
});

test("appointment status updates accept only supported transitions", async () => {
  let calls = 0;
  const { api } = makeApi(async () => {
    calls += 1;
    return response([]);
  });

  await assert.rejects(
    api.updateAppointmentStatus("clinic-id", "appointment-id", "unknown"),
    error => error instanceof SupabaseApiError && error.status === 400,
  );
  assert.equal(calls, 0);
});

test("appointment status changes use an authenticated clinic-scoped patch", async () => {
  const storage = new MemoryStorage();
  storage.setItem("minadental.session.v1", JSON.stringify({
    access_token: "access",
    refresh_token: "refresh",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: "staff-id" },
  }));
  let request;
  const { api } = makeApi(async (url, options) => {
    request = { url, options };
    return response([{ id: "appointment-id", status: "confirmed" }]);
  }, storage);

  const result = await api.updateAppointmentStatus("clinic-id", "appointment-id", "confirmed");

  assert.equal(result.status, "confirmed");
  assert.match(request.url, /clinic_id=eq\.clinic-id/);
  assert.equal(request.options.method, "PATCH");
  assert.deepEqual(JSON.parse(request.options.body), { status: "confirmed" });
});

test("NVIDIA assistant sends only the user's message through the authenticated function", async () => {
  const storage = new MemoryStorage();
  storage.setItem("minadental.session.v1", JSON.stringify({
    access_token: "access",
    refresh_token: "refresh",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: "staff-id" },
  }));
  let request;
  const { api } = makeApi(async (url, options) => {
    request = { url, options };
    return response({ reply: "راهنمای عمومی", model: "test-model" });
  }, storage);

  const result = await api.askNvidiaAssistant("چطور نوبت جدید ثبت کنم؟");

  assert.equal(result.reply, "راهنمای عمومی");
  assert.match(request.url, /functions\/v1\/nvidia-assistant$/);
  assert.equal(request.options.headers.Authorization, "Bearer access");
  assert.deepEqual(JSON.parse(request.options.body), { message: "چطور نوبت جدید ثبت کنم؟" });
});

test("NVIDIA assistant rejects oversized prompts before sending a request", async () => {
  let calls = 0;
  const { api } = makeApi(async () => {
    calls += 1;
    return response({});
  });

  await assert.rejects(api.askNvidiaAssistant("x".repeat(1501)), error => error.status === 400);
  assert.equal(calls, 0);
});

test("server errors are returned to the caller instead of hidden", async () => {
  const { api } = makeApi(async () => response({ message: "not authorized" }, 403));

  await assert.rejects(
    api.signIn("staff@example.test", "wrong"),
    error => error instanceof SupabaseApiError &&
      error.status === 403 &&
      error.message === "not authorized",
  );
});

test("sign-out clears the local session even when the network is unavailable", async () => {
  const storage = new MemoryStorage();
  storage.setItem("minadental.session.v1", JSON.stringify({
    access_token: "access",
    refresh_token: "refresh",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: "staff-id" },
  }));
  const { api } = makeApi(async () => {
    throw new Error("offline");
  }, storage);

  await assert.rejects(api.signOut(), /offline/);
  assert.equal(storage.getItem("minadental.session.v1"), null);
});

test("unconfigured credentials fail closed", async () => {
  const api = new MinaDentalApi({
    url: "",
    anonKey: "",
    fetchImpl: async () => response([]),
    storage: new MemoryStorage(),
  });

  await assert.rejects(api.listPatients("clinic-id"), SupabaseConfigurationError);
});
