# Supabase

Run a migration:

```
npx supabase login
npx supabase link --project-ref <project-ref>
npx supabase db query --remote --yes -f supabase/migrations/<migration>.sql
```

Once it has run, move the file to `supabase/migrations/completed/`.

Deploy the delete-account function (to `https://<project-ref>.supabase.co/functions/v1/delete-account`):

```
npx supabase functions deploy delete-account --yes
```

## Google sign-in

The app sends Google sign-in straight to Google (not through Supabase), so Google's page names this site instead of `<project-ref>.supabase.co`. Google returns an ID token to the page, which passes it to Supabase with `signInWithIdToken`.

Setup:

1. Set `GOOGLE_CLIENT_ID` (the OAuth Web client ID) in `.env` and in Vercel > Settings > Environment Variables, then run `sh tools/stamp-version.sh`. Leave it unset to fall back to Supabase's redirect sign-in.
2. Use the same client ID in Supabase > Authentication > Providers > Google, or Supabase rejects the token.
3. In Google Cloud > Clients > the Web client > **Authorized redirect URIs** (not JavaScript origins), add each, exactly, with the trailing slash, then click **Save**:
   - `https://cains-jawbone-casefile.vercel.app/`
   - `http://localhost:5137/`
   - `https://<project-ref>.supabase.co/auth/v1/callback` (for other providers)
4. In Google Auth Platform > Branding > **Authorized domains**, add `cains-jawbone-casefile.vercel.app` (`vercel.app` itself isn't accepted). localhost doesn't need it.
5. In Supabase > Authentication > URL Configuration > **Redirect URLs**, add `https://cains-jawbone-casefile.vercel.app/**` and `http://localhost:5137/**` (used by other providers; Supabase sends unlisted ones to the Site URL).

Google's page shows the app name from Google Auth Platform > Branding. It is shared by every client in that Google Cloud project.

Troubleshooting:

| Error | Fix |
|---|---|
| `redirect_uri_mismatch` / "register the redirect URI" | Click **error details** on Google's page to see the `redirect_uri` sent; add it exactly to Authorized redirect URIs. Check step 4. Changes can take from 5 minutes to a few hours to apply. |
| Lands on another site with `?code=...` | The redirect URL isn't in Supabase's Redirect URLs (step 5). |
| "Sign-in failed: please try again." | The sign-in was started in another tab or browser session; start again from the same tab. |

Test locally: `python -m http.server 5137`, then open `http://localhost:5137/`.
