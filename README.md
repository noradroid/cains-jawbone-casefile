# Cain's Jawbone case file

Test locally: `python -m http.server 5137`, then open `http://localhost:5137/`.

Supabase setup (database, functions, the Supabase side of sign-in): [supabase/README.md](supabase/README.md).

## Google sign-in

The app sends Google sign-in straight to Google, so Google's page names this site instead of the auth server's domain. Google returns an ID token to the page, which passes it to the auth backend (here Supabase's `signInWithIdToken`; see [supabase/README.md](supabase/README.md#google-sign-in)).

Setup:

1. Set `GOOGLE_CLIENT_ID` (the OAuth Web client ID) in `.env` and in Vercel > Settings > Environment Variables, then run `sh tools/stamp-version.sh`. Leave it unset to fall back to Supabase's redirect sign-in.
2. In Google Cloud > Clients > the Web client > **Authorized redirect URIs** (not JavaScript origins), add each, exactly, with the trailing slash, then click **Save**:
   - `https://cains-jawbone-casefile.vercel.app/`
   - `http://localhost:5137/`
3. In Google Auth Platform > Branding > **Authorized domains**, add `cains-jawbone-casefile.vercel.app` (`vercel.app` itself isn't accepted). localhost doesn't need it.

Troubleshooting:

| Error | Fix |
|---|---|
| `redirect_uri_mismatch` / "register the redirect URI" | Click **error details** on Google's page to see the `redirect_uri` sent; add it exactly to Authorized redirect URIs. Check step 3. Changes can take from 5 minutes to a few hours to apply. |
| "Sign-in failed: please try again." | The sign-in was started in another tab or browser session; start again from the same tab. |

## Ways to do Google sign-in

Google's page says "continue to ..." with the domain that receives the sign-in, so the choice decides whether users see this site or the auth server's domain (e.g. `<project-ref>.supabase.co`).

| Way | How it works | Google's page shows | Needs | Downsides |
|---|---|---|---|---|
| **Direct to Google** (used here) | The page redirects to `accounts.google.com/o/oauth2/v2/auth` with `response_type=id_token`, a hashed nonce and a state. Google returns the ID token in the URL fragment; the page hands it to the auth backend. | This site | Redirect URIs and Authorized domains in Google Cloud; `GOOGLE_CLIENT_ID` | Google only; other providers still need the backend's redirect |
| **Auth backend redirect** (e.g. Supabase's `signInWithOAuth`) | Google returns to the backend's callback, which redirects back to the site with a code that the client library exchanges (PKCE). The fallback here when `GOOGLE_CLIENT_ID` is unset. | The backend's domain | The backend's callback in Google's redirect URIs; the site in the backend's allowed redirect URLs | Shows the backend's domain |
| **Google's button, popup** (Google Identity Services) | Google's script renders a button that opens a popup and returns the ID token to the page. Tried and dropped. | This site | Authorized JavaScript origins (with and without port for localhost); CSP for `accounts.google.com/gsi/` | Ad blockers block `accounts.google.com/gsi/`; popups fail in some browsers (Firefox); white box behind the button on dark pages |
| **Google's button, redirect mode** | Same script, but Google POSTs the ID token to a URL on this site. | This site | A server endpoint (e.g. a Vercel function) to receive the POST and check Google's CSRF cookie | Still loads the blockable script; needs a server |
| **Server-side callback** (e.g. strayblog's `/auth/callback`, `@supabase/ssr`) | The backend redirects to a server route that exchanges the code and stores the session in httpOnly cookies. | The backend's domain | A server (Next.js or similar) | Only for apps with a server; the session can't be read by page scripts (safer against XSS) |

The session is kept in localStorage in every browser-only way (fine here: row level security limits each user to their own row, and the CSP in `vercel.json` limits which scripts can run).

## SEO

What's in the site:

| File | What it does |
|---|---|
| `index.html` `<head>` | Title, description (keep it 120–155 characters), canonical URL, link preview tags (`og:*`, `twitter:card`), JSON-LD (`WebApplication`) and the Search Console verification tag |
| `index.html` `<noscript>` | A plain description of the site for crawlers that don't run JavaScript |
| `index.html` `data-nosnippet` | Keeps the intro's "How to work the case" list out of Google's snippet |
| `og-image.png` | The link preview picture (1200×630) |
| `robots.txt`, `sitemap.xml` | Allow everything; list the homepage |

`pages.json` (the book's text) is loaded by script and deliberately not put in the HTML: it would make the page heavy and fill snippets with the book's text.

Setup:

1. In [Google Search Console](https://search.google.com/search-console), add a **URL prefix** property for `https://cains-jawbone-casefile.vercel.app/` and choose **HTML tag**.
2. Copy only the tag's `content` value into `GOOGLE_SITE_VERIFICATION` in Vercel > Settings > Environment Variables. On Vercel builds, `tools/stamp-version.sh` puts it in place of the `GOOGLE_SITE_VERIFICATION` placeholder in `index.html` (local runs leave the file alone).
3. Deploy, check the tag in View Source on the live page, then click **Verify**.
4. In Search Console, submit `sitemap.xml` under **Sitemaps**, and use **URL Inspection** > **Request indexing** for the homepage.
5. Check with `site:cains-jawbone-casefile.vercel.app` on Google. It takes days to weeks; **Performance** shows which searches find the site.

To rank:

- Links from other sites matter most: r/CainsJawbone, the GitHub repo's About field and README, puzzle forums and Discords.
- "Cain's Jawbone" alone competes with the book itself, so the text aims at searches like "solve Cain's Jawbone" and "Cain's Jawbone tool".
- A custom domain helps over time. If you add one, update the canonical URL, `og:url`, `og:image`, the JSON-LD `url`, `robots.txt`, `sitemap.xml`, and the Google sign-in redirect URIs and Authorized domains.

Check link previews with [opengraph.xyz](https://www.opengraph.xyz/) or by pasting the link into Discord. Sites cache previews, so a changed image can take a while to show.
