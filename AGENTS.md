<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## Database verification

- Database integration tests replay the original SQL history, then newer nonduplicate Drizzle migrations, so Cloud-tool changes are tested too.

## Secret card art

- Members get secret art only as `/api/card-art` links, never storage URLs, so ownership is checked on each download. Builders that read the request live in `*.server.ts`; `.functions.ts` exports ship to the browser.

## Vault loading

- The Vault loader seeds the per-request QueryClient with public event and roster queries; SSR hydration allowlists only these keys to avoid repeating initial reads without serializing account or collection data.
