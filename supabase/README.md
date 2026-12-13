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
