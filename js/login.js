import { supabaseConfig } from "./config.js";
import { MinaDentalApi } from "./supabase-api.js";

const api = new MinaDentalApi(supabaseConfig);
const form = document.querySelector("#login-form");
const submit = document.querySelector("#submit");
const message = document.querySelector("#message");

if (!api.isConfigured) {
  message.textContent = "اتصال هنوز آماده نیست. Project URL و anon key را در js/config.js قرار دهید؛ هرگز service-role key را در مرورگر نگذارید.";
} else {
  submit.disabled = false;
  api.getSession()
    .then(session => {
      if (session) window.location.replace("./mvp.html");
    })
    .catch(error => {
      message.setAttribute("role", "alert");
      message.textContent = error.message;
    });
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!api.isConfigured || submit.disabled) return;
  submit.disabled = true;
  message.setAttribute("role", "status");
  message.textContent = "در حال ورود…";
  try {
    const data = new FormData(form);
    await api.signIn(data.get("email"), data.get("password"));
    window.location.replace("./mvp.html");
  } catch (error) {
    message.setAttribute("role", "alert");
    message.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});
