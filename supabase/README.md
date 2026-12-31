# Account sync

Writing Award uses Supabase Auth for email and password accounts. Postgres stores the writing workspace and draft bank. A private Storage bucket stores prompt images.

## Set up a project

1. In the Supabase dashboard, open **Connect** and copy the project URL and publishable key. Set them in the app's `.env` as `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
2. Apply the migration under `supabase/migrations/` with the Supabase CLI. Use the project's Session pooler URI from the Connect dialog if Direct connection is unavailable. Keep database credentials outside version control and the frontend. Review the migration with `supabase db push --dry-run` before applying it.
3. Under **Authentication → URL Configuration**, set the production Site URL to `https://writing-award-capy.netlify.app`. Allow the app's origin and `/reset-password` URL for confirmation and recovery links. Add the corresponding local URLs when testing locally. For public registration and password recovery, configure custom SMTP in Supabase.
4. Add the two `VITE_SUPABASE_*` variables to Netlify's build environment and rebuild. A build without both variables offers browser-only writing.

## Bring in previous work

On the same browser and site where the writing was saved, sign in, open **Settings → Your account**, and choose **Review browser data**. Check the preview and select **Import into my account**. A Writing Award JSON backup can also be imported from that panel.

Import includes saved prompts, versions, drafts, images and earned progress. When the same prompt or version has different saved text, import keeps a copy of both. Conflicting drafts are available as a recovery download. Signing out returns to the browser-only workspace.
