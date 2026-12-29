import { supabaseConfig } from "./config.js";

if (supabaseConfig.url && supabaseConfig.anonKey) {
  window.location.replace("./login.html");
}
