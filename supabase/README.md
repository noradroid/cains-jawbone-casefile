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

Supabase's side of Google sign-in. The Google Cloud side and the ways to do it are in the [main README](../README.md#google-sign-in).

1. In Google Cloud > Clients, create (or reuse) an OAuth **Web application** client.
2. In Supabase > Authentication > Providers > **Google**, turn it on and paste that client's ID and secret. It must be the same client ID as `GOOGLE_CLIENT_ID`, or Supabase rejects the ID tokens the app sends with `signInWithIdToken`.
3. In the Google client's **Authorized redirect URIs**, add Supabase's callback, `https://<project-ref>.supabase.co/auth/v1/callback`. It is used by `signInWithOAuth` (the fallback when `GOOGLE_CLIENT_ID` is unset, and any other provider).
4. In Supabase > Authentication > URL Configuration > **Redirect URLs**, add `https://cains-jawbone-casefile.vercel.app/**` and `http://localhost:5137/**`. Supabase sends any redirect not listed to the **Site URL**.

| Error | Fix |
|---|---|
| Lands on another site with `?code=...` | The redirect URL isn't in Supabase's Redirect URLs (step 4), so Supabase used the Site URL. |
| Sign-in fails with an audience or nonce error | The client ID in Supabase's Google provider doesn't match `GOOGLE_CLIENT_ID` (step 2). |
