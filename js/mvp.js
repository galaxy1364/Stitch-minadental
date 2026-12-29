import { supabaseConfig } from "./config.js";
import { MinaDentalApi } from "./supabase-api.js";

const api = new MinaDentalApi(supabaseConfig);
const message = document.querySelector("#message");
const account = document.querySelector("#account");
const patientsList = document.querySelector("#patients-list");
const appointmentsList = document.querySelector("#appointments-list");
const patientSelect = document.querySelector("#patient-id");
const appointmentSubmit = document.querySelector("#save-appointment");
const patientForm = document.querySelector("#patient-form");
const patientSearch = document.querySelector("#patient-search");
const patientSubmit = patientForm.querySelector('button[type="submit"]');
const cancelPatientEdit = document.querySelector("#cancel-patient-edit");
let clinicId = null;
let patients = [];
let editingPatientId = null;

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
    patientSelect.add(new Option(`${name} · ${patient.phone}`, patient.id));
  }
  const search = patientSearch.value.trim().toLocaleLowerCase();
  const visiblePatients = rows.filter(patient =>
    `${patient.first_name} ${patient.last_name} ${patient.phone}`.toLocaleLowerCase().includes(search),
  );
  if (rows.length > 0 && visiblePatients.length === 0) {
    patientsList.append(makeElement("li", "بیماری با این عبارت پیدا نشد.", "empty"));
  }
  for (const patient of visiblePatients) {
    const name = `${patient.first_name} ${patient.last_name}`;
    const row = document.createElement("li");
    const details = document.createElement("div");
    details.append(
      makeElement("strong", name),
      makeElement("div", patient.phone, "meta"),
      ...(patient.allergies ? [makeElement("div", `حساسیت: ${patient.allergies}`, "meta")] : []),
    );
    const edit = makeElement("button", "ویرایش");
    edit.type = "button";
    edit.className = "secondary";
    edit.addEventListener("click", () => beginPatientEdit(patient));
    row.append(details, edit);
    patientsList.append(row);
  }
  appointmentSubmit.disabled = rows.length === 0;
}

function beginPatientEdit(patient) {
  editingPatientId = patient.id;
  patientForm.elements.firstName.value = patient.first_name;
  patientForm.elements.lastName.value = patient.last_name;
  patientForm.elements.phone.value = patient.phone;
  patientForm.elements.birthDate.value = patient.birth_date || "";
  patientForm.elements.allergies.value = patient.allergies || "";
  patientSubmit.textContent = "ذخیرهٔ تغییرات";
  cancelPatientEdit.hidden = false;
  patientForm.scrollIntoView({ behavior: "smooth", block: "start" });
}

function finishPatientEdit() {
  editingPatientId = null;
  patientForm.reset();
  patientSubmit.textContent = "ذخیرهٔ بیمار";
  cancelPatientEdit.hidden = true;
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
      makeElement("div", ({
        scheduled: "در انتظار تأیید",
        confirmed: "تأیید شده",
        completed: "انجام شده",
      })[appointment.status] || appointment.status, "meta"),
    );
    const actions = document.createElement("div");
    actions.className = "actions";
    if (appointment.status === "scheduled") {
      actions.append(makeAppointmentAction(appointment, time, "تأیید", "confirmed"));
    } else if (appointment.status === "confirmed") {
      actions.append(makeAppointmentAction(appointment, time, "اتمام", "completed"));
    }
    if (["scheduled", "confirmed"].includes(appointment.status)) {
      actions.append(makeAppointmentAction(appointment, time, "لغو", "cancelled"));
    }
    row.append(details, actions);
    appointmentsList.append(row);
  }
}

function makeAppointmentAction(appointment, time, label, status) {
  const button = makeElement("button", label);
  button.type = "button";
  button.className = "secondary";
  button.setAttribute("aria-label", `${label} نوبت ${time}`);
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      if (status === "cancelled") {
        await api.cancelAppointment(clinicId, appointment.id);
      } else {
        await api.updateAppointmentStatus(clinicId, appointment.id, status);
      }
      showMessage("وضعیت نوبت به‌روزرسانی شد.", "success");
      await loadData();
    } catch (error) {
      showMessage(error.message, "error");
      button.disabled = false;
    }
  });
  return button;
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

patientForm.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const wasEditing = Boolean(editingPatientId);
  patientSubmit.disabled = true;
  try {
    const data = new FormData(form);
    const patient = {
      firstName: data.get("firstName"),
      lastName: data.get("lastName"),
      phone: data.get("phone"),
      birthDate: data.get("birthDate") || null,
      allergies: data.get("allergies"),
    };
    if (wasEditing) {
      await api.updatePatient(clinicId, editingPatientId, patient);
      finishPatientEdit();
    } else {
      await api.createPatient(clinicId, patient);
      form.reset();
    }
    await loadData();
    showMessage(wasEditing ? "اطلاعات بیمار به‌روزرسانی شد." : "بیمار با موفقیت ذخیره شد.", "success");
  } catch (error) {
    showMessage(error.message, "error");
  } finally {
    patientSubmit.disabled = false;
  }
});

cancelPatientEdit.addEventListener("click", finishPatientEdit);
patientSearch.addEventListener("input", () => renderPatients(patients));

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

document.querySelector("#assistant-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.querySelector("#assistant-submit");
  const status = document.querySelector("#assistant-status");
  const answer = document.querySelector("#assistant-answer");
  const message = new FormData(form).get("message");
  button.disabled = true;
  status.dataset.kind = "info";
  status.textContent = "در حال دریافت پاسخ…";
  answer.hidden = true;
  answer.textContent = "";
  try {
    const result = await api.askNvidiaAssistant(message);
    answer.textContent = result.reply;
    answer.hidden = false;
    status.dataset.kind = "success";
    status.textContent = `پاسخ از ${result.model}`;
    form.reset();
  } catch (error) {
    status.dataset.kind = "error";
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

start().catch(error => {
  showMessage(error.message, "error");
  if (error.status === 401) window.location.replace("./login.html");
});
