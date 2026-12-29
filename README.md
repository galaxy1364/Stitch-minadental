# MinaDental

The GitHub Pages entry point is `index.html`, which serves the reception dashboard. The screens from the Stitch archive are available through the dashboard navigation at their original app routes; the archive is kept in the repository. The fixed **ورود به نسخهٔ واقعی MVP** link opens the Supabase-backed patient and appointment workflow.

This repository includes a product/dashboard UI skill and an architecture-review custom agent under `.github/skills/` and `.github/agents/`. They are adapted from the pinned `github/awesome-copilot` revision documented in `THIRD_PARTY_NOTICES.md`; the skill's dashboard playbook preserves existing design tokens and focuses on workflow clarity, responsive behavior, accessibility, and observable UI states.

To preview locally, serve the repository root with a static HTTP server, for example:

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000/`. The page uses Tailwind CSS and fonts from CDNs, so those resources require an internet connection.

## Supabase MVP setup

The MVP uses Supabase Auth and Postgres through the public anon key. It has no service-role key and no patient data is stored in browser storage. Before using real patient records:

1. Create a Supabase project and run `supabase/migrations/20261229203700_mina_dental_mvp.sql` in its SQL editor.
2. Create the clinic staff account in Supabase Auth, then create a clinic and owner membership using the account's UUID:

   ```sql
   insert into public.clinics (name) values ('MinaDental') returning id;
   insert into public.clinic_members (clinic_id, user_id, role)
   values ('<clinic-uuid>', '<auth-user-uuid>', 'owner');
   ```

3. Set `url` and the project's anon/public key in `js/config.js`. Never put a service-role key in the browser or commit it.
4. Open `login.html`, sign in with the created user, and test with synthetic data before entering real patient data.

Row-level security restricts clinic records to authenticated users who have a `clinic_members` row; only owners/admins can delete records. Appointment time overlaps for the same provider are rejected by Postgres. This MVP currently supports one active clinic membership per login screen; privacy, hosting-region, backup, and legal requirements must be reviewed before production patient use.

Run the dependency-free API tests with:

```sh
npm test
```

## NVIDIA Build assistant

The app's AI assistant uses NVIDIA's OpenAI-compatible hosted chat-completions API through a Supabase Edge Function. It does not need a local NVIDIA GPU. The NVIDIA key and model ID are server secrets, never browser settings. The function requires a signed-in clinic member, limits each account to 20 requests per UTC day, blocks common email/phone/national-ID patterns, sends no patient-record context, and is limited to software and non-clinical clinic-workflow questions. Do not enter patient or health information; the pattern check cannot guarantee detection of every sensitive detail.

After creating a Supabase project and running both migrations:

1. Pick a model enabled for your NVIDIA Build account and set secrets on the Supabase project:

   ```sh
   supabase secrets set NVIDIA_API_KEY=your-NVIDIA-API-key NVIDIA_MODEL_ID=your-enabled-model
   ```

2. Deploy the proxy:

   ```sh
   supabase functions deploy nvidia-assistant
   ```

3. Configure `js/config.js` with the Supabase project URL and public anon key. Keep the NVIDIA key only in Supabase secrets.

To use the same hosted NVIDIA endpoint for development/design prompts, set `NVIDIA_API_KEY` and `NVIDIA_MODEL_ID` in a local shell (do not commit them), then pipe a prompt. Do not send patient data, private code, credentials, or other confidential material to this third-party API:

```sh
printf '%s' 'Review the booking flow for accessibility issues.' | node scripts/nvidia-build.mjs
```

The NVIDIA API endpoint follows NVIDIA's published hosted chat-completions example at `https://integrate.api.nvidia.com/v1/chat/completions`. No live request can be verified until an account key, enabled model, and Supabase project are configured.
