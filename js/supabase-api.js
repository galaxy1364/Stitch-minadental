const SESSION_KEY = "minadental.session.v1";
const REFRESH_SKEW_MS = 60_000;

function requireReturnedRow(rows, entity) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new SupabaseApiError(`رکورد ${entity} پیدا نشد یا قابل‌دسترسی نیست.`, 404);
  }
  return rows[0];
}

function getDefaultStorage() {
  try {
    return globalThis.sessionStorage || null;
  } catch {
    return null;
  }
}

export class SupabaseApiError extends Error {
  constructor(message, status, payload = null) {
    super(message);
    this.name = "SupabaseApiError";
    this.status = status;
    this.payload = payload;
  }
}

export class SupabaseConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = "SupabaseConfigurationError";
  }
}

export class MinaDentalApi {
  constructor({ url, anonKey, fetchImpl = globalThis.fetch, storage = getDefaultStorage() }) {
    this.url = String(url || "").replace(/\/+$/, "");
    this.anonKey = String(anonKey || "").trim();
    this.fetchImpl = fetchImpl;
    this.storage = storage;
  }

  get isConfigured() {
    if (!this.url || !this.anonKey || this.anonKey.includes("YOUR_")) return false;
    try {
      const parsed = new URL(this.url);
      return parsed.protocol === "https:" ||
        (parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname));
    } catch {
      return false;
    }
  }

  requireConfiguration() {
    if (!this.isConfigured) {
      throw new SupabaseConfigurationError("تنظیمات Supabase در js/config.js کامل نشده است.");
    }
    if (typeof this.fetchImpl !== "function") {
      throw new SupabaseConfigurationError("Fetch API در این مرورگر در دسترس نیست.");
    }
  }

  readSession() {
    const raw = this.storage?.getItem(SESSION_KEY);
    if (!raw) return null;
    try {
      const session = JSON.parse(raw);
      if (typeof session.access_token !== "string" ||
          typeof session.refresh_token !== "string" ||
          !session.user?.id) {
        this.clearSession();
        return null;
      }
      return session;
    } catch {
      this.clearSession();
      return null;
    }
  }

  writeSession(session) {
    if (!this.storage) throw new SupabaseConfigurationError("ذخیره‌سازی امن نشست مرورگر در دسترس نیست.");
    this.storage.setItem(SESSION_KEY, JSON.stringify(session));
  }

  clearSession() {
    this.storage?.removeItem(SESSION_KEY);
  }

  async request(path, { method = "GET", body, accessToken, prefer } = {}) {
    this.requireConfiguration();
    const headers = {
      apikey: this.anonKey,
      Accept: "application/json",
    };
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (prefer) headers.Prefer = prefer;

    const response = await this.fetchImpl(`${this.url}/${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const raw = await response.text();
    let payload = null;
    if (raw) {
      try {
        payload = JSON.parse(raw);
      } catch {
        payload = raw;
      }
    }
    if (!response.ok) {
      const message = payload?.message || payload?.msg || payload?.error_description ||
        `درخواست به Supabase با خطای ${response.status} روبه‌رو شد.`;
      throw new SupabaseApiError(message, response.status, payload);
    }
    return payload;
  }

  async signIn(email, password) {
    const normalizedEmail = String(email || "").trim().toLowerCase();
    if (!normalizedEmail || !String(password || "")) {
      throw new SupabaseApiError("ایمیل و گذرواژه را وارد کنید.", 400);
    }
    const result = await this.request("auth/v1/token?grant_type=password", {
      method: "POST",
      body: { email: normalizedEmail, password },
    });
    if (!result?.access_token || !result?.refresh_token || !result?.user?.id) {
      throw new SupabaseApiError("پاسخ ورود از Supabase ناقص بود.", 502, result);
    }
    const session = {
      access_token: result.access_token,
      refresh_token: result.refresh_token,
      expires_at: result.expires_at || Math.floor(Date.now() / 1000) + result.expires_in,
      user: { id: result.user.id, email: result.user.email || normalizedEmail },
    };
    this.writeSession(session);
    return session;
  }

  async getSession() {
    const session = this.readSession();
    if (!session) return null;
    if (session.expires_at * 1000 > Date.now() + REFRESH_SKEW_MS) return session;
    if (!session.refresh_token) {
      this.clearSession();
      return null;
    }

    try {
      const refreshed = await this.request("auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        body: { refresh_token: session.refresh_token },
      });
      if (!refreshed?.access_token || !refreshed?.refresh_token) {
        throw new SupabaseApiError("پاسخ تمدید نشست از Supabase ناقص بود.", 502, refreshed);
      }
      const nextSession = {
        access_token: refreshed.access_token,
        refresh_token: refreshed.refresh_token,
        expires_at: refreshed.expires_at || Math.floor(Date.now() / 1000) + refreshed.expires_in,
        user: { id: refreshed.user?.id || session.user.id, email: refreshed.user?.email || session.user.email },
      };
      this.writeSession(nextSession);
      return nextSession;
    } catch (error) {
      if (error instanceof SupabaseApiError && [400, 401].includes(error.status)) this.clearSession();
      throw error;
    }
  }

  async signOut() {
    const session = this.readSession();
    if (!session) return;
    try {
      await this.request("auth/v1/logout", { method: "POST", accessToken: session.access_token });
    } finally {
      this.clearSession();
    }
  }

  async authorizedRequest(path, options = {}) {
    this.requireConfiguration();
    const session = await this.getSession();
    if (!session) throw new SupabaseApiError("برای ادامه وارد حساب کاربری شوید.", 401);
    return this.request(path, { ...options, accessToken: session.access_token });
  }

  async getClinicMembership() {
    const session = await this.getSession();
    if (!session) throw new SupabaseApiError("برای ادامه وارد حساب کاربری شوید.", 401);
    const query = new URLSearchParams({
      select: "clinic_id,role",
      user_id: `eq.${session.user.id}`,
      limit: "1",
    });
    const rows = await this.request(`rest/v1/clinic_members?${query}`, {
      accessToken: session.access_token,
    });
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new SupabaseApiError("این حساب به کلینیک مینادنتال متصل نشده است.", 403);
    }
    return rows[0];
  }

  async listPatients(clinicId) {
    const query = new URLSearchParams({
      select: "id,first_name,last_name,phone,birth_date,allergies,created_at",
      clinic_id: `eq.${clinicId}`,
      order: "last_name.asc,first_name.asc",
      limit: "500",
    });
    return this.authorizedRequest(`rest/v1/patients?${query}`);
  }

  async createPatient(clinicId, input) {
    const patient = this.validatePatientInput(input);
    patient.clinic_id = clinicId;
    const rows = await this.authorizedRequest("rest/v1/patients", {
      method: "POST",
      body: patient,
      prefer: "return=representation",
    });
    return requireReturnedRow(rows, "بیمار");
  }

  validatePatientInput(input) {
    const patient = {
      first_name: String(input.firstName || "").trim(),
      last_name: String(input.lastName || "").trim(),
      phone: String(input.phone || "").trim(),
      birth_date: input.birthDate || null,
      allergies: String(input.allergies || "").trim(),
    };
    if (!patient.first_name || !patient.last_name || !patient.phone) {
      throw new SupabaseApiError("نام، نام خانوادگی و شمارهٔ تماس الزامی است.", 400);
    }
    return patient;
  }

  async updatePatient(clinicId, patientId, input) {
    const query = new URLSearchParams({
      id: `eq.${patientId}`,
      clinic_id: `eq.${clinicId}`,
    });
    const rows = await this.authorizedRequest(`rest/v1/patients?${query}`, {
      method: "PATCH",
      body: this.validatePatientInput(input),
      prefer: "return=representation",
    });
    return requireReturnedRow(rows, "بیمار");
  }

  async listAppointments(clinicId) {
    const query = new URLSearchParams({
      select: "id,patient_id,provider_name,starts_at,ends_at,status",
      clinic_id: `eq.${clinicId}`,
      status: "neq.cancelled",
      order: "starts_at.asc",
      limit: "500",
    });
    return this.authorizedRequest(`rest/v1/appointments?${query}`);
  }

  async createAppointment(clinicId, input) {
    const startsAt = new Date(input.startsAt);
    const endsAt = new Date(input.endsAt);
    if (!input.patientId || !input.providerName?.trim() ||
        Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) ||
        endsAt <= startsAt) {
      throw new SupabaseApiError("بیمار، پزشک و بازهٔ زمانی معتبر لازم است.", 400);
    }
    const rows = await this.authorizedRequest("rest/v1/appointments", {
      method: "POST",
      body: {
        clinic_id: clinicId,
        patient_id: input.patientId,
        provider_name: input.providerName.trim(),
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        notes: String(input.notes || "").trim(),
      },
      prefer: "return=representation",
    });
    return requireReturnedRow(rows, "نوبت");
  }

  async cancelAppointment(clinicId, appointmentId) {
    return this.updateAppointmentStatus(clinicId, appointmentId, "cancelled");
  }

  async askNvidiaAssistant(message) {
    const text = String(message || "").trim();
    if (!text || text.length > 1500) {
      throw new SupabaseApiError("متن باید بین ۱ تا ۱۵۰۰ نویسه باشد.", 400);
    }
    return this.authorizedRequest("functions/v1/nvidia-assistant", {
      method: "POST",
      body: { message: text },
    });
  }

  async updateAppointmentStatus(clinicId, appointmentId, status) {
    if (!["confirmed", "cancelled", "completed"].includes(status)) {
      throw new SupabaseApiError("وضعیت نوبت معتبر نیست.", 400);
    }
    const query = new URLSearchParams({
      id: `eq.${appointmentId}`,
      clinic_id: `eq.${clinicId}`,
    });
    const rows = await this.authorizedRequest(`rest/v1/appointments?${query}`, {
      method: "PATCH",
      body: { status },
      prefer: "return=representation",
    });
    return requireReturnedRow(rows, "نوبت");
  }
}
