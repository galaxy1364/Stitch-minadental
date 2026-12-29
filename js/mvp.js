import { supabaseConfig } from "./config.js";
import { MinaDentalApi } from "./supabase-api.js";

const api = new MinaDentalApi(supabaseConfig);
const message = document.querySelector("#message");
const account = document.querySelector("#account");
const patientsList = document.querySelector("#patients-list");
const appointmentsList = document.querySelector("#appointments-list");
const patientSelect = document.querySelector("#patient-id");
const appointmentSubmit = document.querySelector("#save-appointment");
let clinicId = null;
let patients = [];

function showMessage(text, kind = "info") {
  message.dataset.kind = kind;
  message.textContent = text;
}

function makeElement(tag, text, className = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

function renderPatients(rows) {
  patientsList.replaceChildren();
  patientSelect.replaceChildren(new Option("یک بیمار انتخاب کنید", ""));
  if (rows.length === 0) patientsList.append(makeElement("li", "هنوز بیماری ثبت نشده است.", "empty"));
  for (const patient of rows) {
    const name = `${patient.first_name} ${patient.last_name}`;
    const row = document.createElement("li");
    const details = document.createElement("div");
    details.append(
      makeElement("strong", name),
      makeElement("div", patient.phone, "meta"),
      ...(patient.allergies ? [makeElement("div", `حساسیت: ${patient.allergies}`, "meta")] : []),
    );
    row.append(details);
    patientsList.append(row);
    patientSelect.add(new Option(`${name} · ${patient.phone}`, patient.id));
  }
  appointmentSubmit.disabled = rows.length === 0;
}

function renderAppointments(rows) {
  appointmentsList.replaceChildren();
  if (rows.length === 0) {
    appointmentsList.append(makeElement("li", "نوبتی ثبت نشده است.", "empty"));
    return;
  }
  const patientNames = new Map(patients.map(p => [p.id, `${p.first_name} ${p.last_name}`]));
  for (const appointment of rows) {
    const row = document.createElement("li");
    const details = document.createElement("div");
    const time = new Intl.DateTimeFormat("fa-IR", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Tehran",
    }).format(new Date(appointment.starts_at));
    details.append(
      makeElement("strong", patientNames.get(appointment.patient_id) || "بیمار"),
      makeElement("div", `${time} · ${appointment.provider_name}`, "meta"),
      makeElement("div", appointment.status, "meta"),
    );
    const cancel = makeElement("button", "لغو");
    cancel.type = "button";
    cancel.className = "secondary";
    cancel.setAttribute("aria-label", `لغو نوبت ${time}`);
    cancel.addEventListener("click", async () => {
      cancel.disabled = true;
      try {
        await api.cancelAppointment(clinicId, appointment.id);
        showMessage("نوبت لغو شد.", "success");
        await loadData();
      } catch (error) {
        showMessage(error.message, "error");
        cancel.disabled = false;
      }
    });
    row.append(details, cancel);
    appointmentsList.append(row);
  }
}

async function loadData() {
  const [patientRows, appointmentRows] = await Promise.all([
    api.listPatients(clinicId),
    api.listAppointments(clinicId),
  ]);
  patients = patientRows;
  renderPatients(patientRows);
  renderAppointments(appointmentRows);
}

async function start() {
  if (!api.isConfigured) {
    window.location.replace("./login.html");
    return;
  }
  const session = await api.getSession();
  if (!session) {
    window.location.replace("./login.html");
    return;
  }
  account.textContent = session.user.email || "حساب کاربری";
  const membership = await api.getClinicMembership();
  clinicId = membership.clinic_id;
  await loadData();
  showMessage("اطلاعات از پایگاه‌دادهٔ کلینیک دریافت شد.", "success");
}

document.querySelector("#patient-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const data = new FormData(form);
    await api.createPatient(clinicId, {
      firstName: data.get("firstName"),
      lastName: data.get("lastName"),
      phone: data.get("phone"),
      birthDate: data.get("birthDate") || null,
      allergies: data.get("allergies"),
    });
    form.reset();
    await loadData();
    showMessage("بیمار با موفقیت ذخیره شد.", "success");
  } catch (error) {
    showMessage(error.message, "error");
  } finally {
    submit.disabled = false;
  }
});

document.querySelector("#appointment-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const data = new FormData(form);
    await api.createAppointment(clinicId, {
      patientId: data.get("patientId"),
      providerName: data.get("providerName"),
      startsAt: data.get("startsAt"),
      endsAt: data.get("endsAt"),
      notes: data.get("notes"),
    });
    form.reset();
    await loadData();
    showMessage("نوبت با موفقیت ذخیره شد.", "success");
  } catch (error) {
    showMessage(error.message, "error");
  } finally {
    submit.disabled = patients.length === 0;
  }
});

document.querySelector("#logout").addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await api.signOut();
    window.location.replace("./login.html");
  } catch (error) {
    showMessage(error.message, "error");
    button.disabled = false;
  }
});

start().catch(error => {
  showMessage(error.message, "error");
  if (error.status === 401) window.location.replace("./login.html");
});
