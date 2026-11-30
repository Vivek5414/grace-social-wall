# Grace Social Wall

Grace Social Wall is a responsive admin dashboard for reviewing social content in a demo workspace.

## Getting Started

Run the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to view the dashboard.

## Public Instagram Demo

The root URL redirects to `/demo`, a public, read-only Instagram Hashtag Discovery page. It does not load administrator records, use Supabase, or save search results. The authenticated dashboard remains at `/admin`, and `/instagram-test` is admin-only; if Supabase public configuration is absent, `/admin`, `/login`, and `/instagram-test` redirect to the demo rather than failing during session setup.

The demo selects **Automatic (Recommended)** initially and tries Meta Accounts 1–5 sequentially when an account is unavailable. You can also manually select any Meta account or Apify. Configure `APIFY_API_TOKEN` and the server-side Meta variables below.

- `APIFY_API_TOKEN` — Apify API token for the `apify/instagram-scraper` actor.
- `META_API_1_ACCESS_TOKEN` — Meta/Instagram Graph API access token. Keep it server-side; never add a `NEXT_PUBLIC_` prefix.
- `META_API_1_IG_USER_ID` — Primary Instagram Professional account ID (`17841463799146136`).
- `META_API_1_VERSION` and `META_API_1_BASE_URL` — Graph API version and base URL (defaults: `v27.0` and `https://graph.facebook.com`).
- `META_API_2_ACCESS_TOKEN` and `META_API_2_IG_USER_ID` — Account 2 credentials (`17841475164391623`); available to Automatic mode and manual selection.
- `META_API_3_ACCESS_TOKEN` and `META_API_3_IG_USER_ID` — Account 3 credentials; available to Automatic mode and manual selection.
- `META_API_3_VERSION` and `META_API_3_BASE_URL` — Account 3 Graph API version and base URL (defaults: `v27.0` and `https://graph.facebook.com`).
- `META_API_4_ACCESS_TOKEN` and `META_API_4_IG_USER_ID` — Account 4 credentials; available to Automatic mode and manual selection.
- `META_API_4_VERSION` and `META_API_4_BASE_URL` — Account 4 Graph API version and base URL (defaults: `v27.0` and `https://graph.facebook.com`).
- `META_API_5_ACCESS_TOKEN`, `META_API_5_IG_USER_ID`, `META_API_5_VERSION`, and `META_API_5_BASE_URL` — Account 5 server-side configuration; available to Automatic mode and manual selection.

Do not prefix these variables with `NEXT_PUBLIC_`. Automatic mode tries Meta Accounts 1–5 sequentially; Apify remains a manual selection. Apify runs are capped at 30 posts (10 per gallery page), a 45-second actor timeout, and a $0.50 maximum actor charge per search. Load More reads the completed run's dataset and does not start another actor run; its encrypted cursor expires after 30 minutes. Set an overall spending limit in Apify as well. Only one matching search runs concurrently per server instance. Keep `.env.local` local; it is ignored by Git. Supabase variables are only needed for the separate administrator workspace:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or the legacy `NEXT_PUBLIC_SUPABASE_ANON_KEY`)

Copy `.env.example` to `.env.local` for local development. The Meta token must belong to a Meta app with Instagram Graph API access for the configured Professional account. For local setup, verify `.env.local` remains ignored with `git check-ignore .env.local`.

### Deploy to Vercel

1. Import this repository into Vercel and keep the detected Next.js framework and `npm run build` build command.
2. Add `APIFY_API_TOKEN` in **Project Settings → Environment Variables** to enable Apify. Add each Meta account's matching ID and access token to enable its manual provider choice.
3. Ensure the Meta app and account have the required Instagram Graph API permissions and public-content access before selecting Meta.
4. Deploy or redeploy, then open the deployment root. It should show the public demo without Supabase variables.
5. Test a hashtag and confirm the API response includes public media before presenting. Instagram may omit or expire media URLs, and its hashtag-discovery quota is account-wide.

The public demo endpoint has a small in-memory per-client request limit. Vercel instances do not share that memory, so configure Vercel Firewall/rate limiting for `/api/demo/instagram/discover` before sharing the URL broadly. Do not treat the in-process limit as a global quota control.

## Manual Instagram Test Dashboard

The admin-only `/instagram-test` page supports five Meta accounts. Automatic is selected initially and tries Accounts 1–5 sequentially; manual account selection remains available, and Apify is not part of automatic fallback. Configure these server-only variables:

- `META_API_1_VERSION`, `META_API_1_BASE_URL`, `META_API_1_IG_USER_ID`, and `META_API_1_ACCESS_TOKEN` for Account 1.
- `META_API_2_VERSION`, `META_API_2_BASE_URL`, `META_API_2_IG_USER_ID`, and `META_API_2_ACCESS_TOKEN` for Account 2.
- `META_API_3_VERSION`, `META_API_3_BASE_URL`, `META_API_3_IG_USER_ID`, and `META_API_3_ACCESS_TOKEN` for Account 3.
- `META_API_4_VERSION`, `META_API_4_BASE_URL`, `META_API_4_IG_USER_ID`, and `META_API_4_ACCESS_TOKEN` for Account 4.
- `META_API_5_VERSION`, `META_API_5_BASE_URL`, `META_API_5_IG_USER_ID`, and `META_API_5_ACCESS_TOKEN` for Account 5.
- `INSTAGRAM_MAX_HASHTAGS_PER_ACCOUNT=30` sets the local rolling seven-day estimate.

Keep each access token paired with its matching Instagram User ID; all five IDs must be distinct. The Meta app and token must have the Instagram Graph API permissions and public-content access required for `ig_hashtag_search`, `recent_media`, and `top_media`. Keep all access tokens exclusively in server environment settings; they are never returned to the browser.

To test local quota tracking in a non-production environment, temporarily set `INSTAGRAM_MAX_HASHTAGS_PER_ACCOUNT=1` and restart the server. Search one hashtag with an account, then explicitly choose another account for another search. Repeating an already tracked hashtag does not consume another local slot. Restore the limit to `30` after testing. A local quota estimate does not override Meta's account-level quota.

Meta error code `18` with subcode `2207034` means Meta's account-level rolling hashtag-search quota is exhausted; it is not the demo endpoint's per-client request limit. The affected account is cooled down for seven days within the current server process (HTTP 400 is not retried). Select another configured account or Apify, or wait for a slot to become available in Meta's rolling seven-day quota window. Meta permission errors, invalid tokens, malformed requests, and configuration errors are reported for the selected provider and never trigger account switching. Each account's token must have the required permissions and access to its assigned Instagram account.

After code `18` / subcode `2207034`, the affected account is skipped for seven days within the current server process rather than being retried on each manual request. Meta hashtag media requests use documented fields and do not request `username`, `owner`, or unsupported media fields. Pagination follows Meta's `paging.next` URL through short-lived server-side cursors bound to the hashtag and selected Instagram account; a cursor cannot be continued under another account. An explicitly invalid Meta cursor restarts that media edge once. Code 100 errors keep Meta's message, type, HTTP status, subcode, and trace ID for diagnosis instead of being automatically labeled as cursor errors.

Code 190 authentication failures are not retried with the same token during the current process; replacing the configured token allows a new attempt. Only a token fingerprint is retained in memory, never the token itself. Each account has separate permission, authentication, and quota errors.

Quota tracking is in-memory and per server process. It resets on restart, is not shared between deployment instances, and cannot confirm the actual Meta account quota; Meta's account-level rolling limit remains authoritative. Hashtag searches and media requests are manual only, results are temporary in the page, and this feature creates no tables or Supabase records.

## Dashboard behavior

- The admin dashboard reads posts, hashtag relationships, hashtags, and moderation activity from the existing Supabase tables using the signed-in administrator's session.
- After searching a hashtag in Hashtag Manager, administrators can open the returned recent Instagram results in Social Posts. These API results are temporary, read-only, and are not saved or moderated.
- Social Integrations links to `/instagram-test`, a separate admin-only manual Graph API test dashboard. Hashtag lookup and recent/top media requests run only after a user action; the page does not poll, schedule, or fetch Meta data on load. Test results are held in browser memory and are not saved to Supabase.
- Post totals use database counts. Platform distribution describes only the latest 100 loaded posts.
- Approve, Reject, and Remove use the additive `moderate_social_post` RPC to update `social_posts` and append an entry to `social_moderation_logs` in one transaction. Removing a post sets its status to `removed`; it does not delete the database row. Review `supabase/migrations/20261123002000_atomic_social_post_moderation.sql` before applying it manually.
- Administrators can create, edit, activate/deactivate, and delete hashtags. The foreign key may block deleting a hashtag already associated with posts.
- The dedicated private `grace-social-wall-media` bucket stores admin-uploaded post attachments. The dashboard issues five-minute signed links after verifying administrator access.
- The public demo's Apify provider and existing administrator features remain separate from the manual three-account Instagram test. Facebook, X, and LinkedIn remain unconnected.
- Reusable dashboard components are organized under `src/components/dashboard/`; Supabase reads are in `src/lib/dashboard/data.ts`.
- Dashboard styles use global CSS in `src/app/globals.css`.

## Administrator Access Setup

1. In the Supabase Dashboard for this project, open **SQL Editor** and run `supabase/migrations/20261122162000_admin_allowlist.sql`.
2. Then run `supabase/migrations/20261122170000_admin_social_moderation_policies.sql`. It adds policies and grants to the existing social tables; it does not recreate or rename them.
3. Run `supabase/migrations/20261122170500_admin_social_grant_reconciliation.sql` to reassert the least-privilege grants and enable allowlisted administrators to delete hashtags. This is safe to use after the second migration; do not rerun a migration whose policies already exist. Foreign-key references can still prevent deleting a hashtag used by posts.
4. Run `supabase/migrations/20261122192000_admin_private_media_bucket.sql` to create the new private media bucket and bucket-scoped admin policies. It does not modify existing buckets or policies.
5. In **Authentication → Settings**, disable public sign-ups. Provision administrator users through the Supabase Dashboard, not a public registration page.
6. In **Authentication → Users**, invite the administrator. Copy that user's UUID and add it in the SQL Editor:

   ```sql
   insert into public.admin_users (user_id)
   values ('<AUTH_USER_UUID>'::uuid)
   on conflict (user_id) do nothing;
   ```

The first migration grants no browser insert, update, or delete access to `admin_users`. It creates `public.is_admin()` for the social moderation policies. The second migration establishes the RLS policies and least-privilege grants. The third reasserts those grants (including removal of privileges such as `TRUNCATE`) and grants hashtag deletion to allowlisted administrators only. RLS policies preserve reads for active hashtags, approved posts, and their hashtag links. Post deletion is not granted, and moderation logs can only be read or inserted by administrators (logs are immutable).

The admin dashboard requires both migrations and an allowlisted administrator. Social post reads and moderation actions also depend on the administrator RLS policies from the second migration.

The moderation RPC migration is additive and uses the caller's authenticated session with `SECURITY INVOKER`; it does not disable or bypass RLS. Review and apply it manually before using the updated moderation actions. To inspect the live hashtag update policies and grants without changing data, run `supabase/manual/diagnose-hashtag-update.sql` in the SQL Editor.

The live hashtag policy/grant reconciliation in `supabase/migrations/20261123005000_reconcile_social_hashtag_admin_access.sql` is also manual. Apply it only when its preflight confirms the admin SELECT policy is missing; it aborts if that policy name already exists. It preserves public active-hashtag SELECT access, adds allowlisted-admin SELECT access needed to manage inactive hashtags, and narrows hashtag table privileges to the dashboard's required operations. Review any other consumers of `social_hashtags` before applying it.

Run the project checks with:

```bash
npm run lint
npm test
npm run build
```

`npm test` runs isolated admin-mutation tests and read-only route smoke checks against `GRACE_SOCIAL_WALL_BASE_URL` (defaults to `http://localhost:3000`); route checks expect the app to be running. Mutation tests use a fake repository and do not sign in or change database records.
