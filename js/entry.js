import { supabaseConfig } from "./config.js";
import { MinaDentalApi } from "./supabase-api.js";

if (new MinaDentalApi(supabaseConfig).isConfigured) {
  window.location.replace("./login.html");
}
