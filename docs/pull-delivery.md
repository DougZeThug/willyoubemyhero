# Who pulled you · device delivery

**Leave delivery disabled.** The repository has the Progressier manifest and deferred script in `src/routes/__root.tsx` and the matching import in `public/progressier.js`. The enrollment flow in `src/hooks/use-pull-device.ts` calls `provider.add({ id })`. It is the only Progressier ID writer found in application source. The server entry in `vite.config.ts` uses `src/server.ts` and the Nitro Cloudflare build. Published worker registration, project settings, targeting, provider proof, scheduler and phone delivery still need operator verification.

The [Progressier guide](https://intercom.help/progressier/en/articles/13680309-progressier-api-integration-documentation-for-ai-agents) documents `progressier.add({id})` and `recipients.id`. Its [troubleshooting guide](https://intercom.help/progressier/en/articles/11006244-how-to-troubleshoot-sending-push-notifications-with-progressier) explains why a successful request can match zero subscriptions. Neither establishes a server-verifiable, unique live binding. [WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) requires a Home Screen web app and user interaction on supported iPhones and iPads.

## Preconditions

1. Complete the [in-app rollout](pull-activity.md) in isolation. Keep the existing manifest, script, service worker, install UI and other notification categories intact. Inspect the actual installed app, confirm its worker URL and scope, and check the current dashboard for any existing ID use, including integrations outside the repo. If an ID is shared, stop until a safe migration is established. Never overwrite an existing integration.
2. Check for provider prompts on load, sign-in, pack opening and installation. Verify that a deliberate settings tap and browser permission result in a live subscription under `/progressier.js` using the installed SDK. The client waits briefly for the SDK and subscription. It never installs a second worker or creates an independent push subscription. If Progressier needs another documented activation step, verify that step before enabling. Exclude `/_serverFn/*` and `/api/*` from PWA caches and request capture. Confirm the private responses are never stored in a deployed worker or CDN.
3. Obtain provider support for a trusted, current check of exactly one active subscription for each alias in this project, including detection of unsubscribe, changed endpoints and multiple matches. Verify dashboard support for the alias length. Implement the verifier contract below against that trusted source. This is an application contract, **not a documented Progressier endpoint**. Do not use a browser echo, a screenshot, the existence of a permission, or a successful send as proof.
4. Verify the exact project POST endpoint in the dashboard's API Docs. Check the HTTPS host is within `progressier.com` or `progressier.app`, with a path and no query, fragments, redirects or embedded credentials. If the approved endpoint differs, stop for review. Confirm that 429 means no message was accepted before allowing automatic retries. Disable payload and header logging for the provider, verifier, worker, CDN and scheduler.

## Runtime configuration

Inject these names as server-only bindings available through `process.env`. Never use a client-visible prefix. Keep all credentials distinct. No credentials or server URLs need to be pasted into chat.

| Name                        | Operator action                                                                                                                                            |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PULL_PUSH_ENABLED`         | Leave absent or false. Only the exact string `true` starts enrollment and sending.                                                                         |
| `PULL_EXCLUSIVE_ID_PROJECT` | Supply the public project identifier shared by the installed manifest, script and worker only after confirming exclusive control of the provider ID field. |
| `PULL_PROGRESSIER_ENDPOINT` | Exact verified project POST address. No endpoint is inferred from the public script.                                                                       |
| `PULL_PROGRESSIER_TOKEN`    | Project API bearer secret.                                                                                                                                 |
| `PULL_BINDING_VERIFIER`     | Trusted operator-controlled HTTPS POST address with a non-root path.                                                                                       |
| `PULL_BINDING_SECRET`       | Dedicated bearer secret for that verifier.                                                                                                                 |
| `PULL_CRON_SECRET`          | Independent, high-entropy scheduler bearer secret of at least 32 characters.                                                                               |

The verifier receives JSON with `project`, `nonce`, `alias` and `subscription`. The latter is the lowercase hex SHA-256 of the UTF-8 push subscription endpoint. The raw endpoint stays on the browser and with its push provider. Resolve the alias in the named project independently. Return these four fields plus integer `matches` for all subscriptions under the alias and boolean `active` for the exact requested subscription. Approve only one match with the same endpoint digest, fresh provider status and explicit permission. Never cache the answer. Return an unavailable response if evidence is inconclusive. A confirmed mismatch or inactive subscription revokes that binding. The sender checks again on every delivery. A verifier that simply trusts the incoming digest is unsafe.

Server code pins the origin to `https://willyoubemyhero.com`, the project to the existing manifest ID and the destination to `/you?view=pulls`. For an authorized isolated staging exercise, use a separately reviewed staging build with its own matching origin, project, worker and test credentials. Never point a preview at production or relax these checks to support arbitrary hosts.

## Scheduler and stop procedure

Configure an external HTTPS scheduler with this exact job only after authorization. Store the header value via the scheduler's secret manager. Do not put it in a URL, invoke the route from the browser or enable request logging.

| Field    | Setting                                                                    |
| -------- | -------------------------------------------------------------------------- |
| Schedule | `* * * * *` in UTC                                                         |
| Method   | `POST`                                                                     |
| URL      | `https://willyoubemyhero.com/api/jobs/pull-dispatch`                       |
| Header   | `Authorization` with the Bearer scheme and the value of `PULL_CRON_SECRET` |
| Body     | Empty                                                                      |
| Deadline | 30 seconds, redirects disabled, no scheduler retries                       |

Confirm unauthorized requests return 404, disabled authorized requests return 503, and an authorized enabled run with an empty queue returns 204. No payload is returned. The job drains at most six leases per invocation. A 204 only establishes worker completion. Track aggregate outcome counts in the private database, never aliases or participant data.

For an immediate stop, disable the external schedule and remove `PULL_PUSH_ENABLED` from the runtime. Wait for in-flight attempts to settle. Provider-accepted messages cannot be recalled. Keep the in-app rollout and records intact. Before restart, inspect the queue. To require fresh opt-in after an incident, the database owner can delete only `pull_activity.devices`, which also removes pending attempts and preserves digest receipts, history, cards and privacy settings.

## Delivery and recovery

- The scheduler consumes eligible, still unread activity after a 15-minute grace period. A unique recipient and New York date freeze a digest with one attempt series per eligible installation. Later daytime pulls stay in-app. A grace period ending at or after 9 p.m. defers to 9 a.m. local time, including across DST. Activity expires after 24 elapsed hours. Missed daytime digests are suppressed at the next day's boundary.
- PostgreSQL grants a two-minute lease. An abandoned lease before preparation can be recovered. Immediately before sending, the database checks the lease, date, time, current eligibility, enrollment, visibility and read state. Preparation commits an uncertain result before network I/O. A crash from then on, timeout, 408 or server error can lose an alert. Never replay an ambiguous send. Rate limits and temporary proof failures back off for five, then twenty minutes, with three attempts total. Check the next scheduled run after an outage. Never rewrite a pack or clear a receipt to force a retry.
- The shipped UI starts enrollment only after a deliberate tap. The server authorizes the member session, issues the alias and requires independent proof of binding. It cannot verify a browser gesture. Pending registration expires in five minutes. Enrollment ends at session expiry or 30 days, whichever comes first. Account and code changes invalidate bindings. A browser permission change, logout or account switch queues a revocation with a one-purpose capability, retried on reconnect and foreground. Opt-out leaves all other Progressier subscriptions alone.
- An offline phone cannot update the server immediately. A generic message already queued or accepted can still appear before the phone reconnects and revocation arrives. Test this limitation before approval. Keep sending off if the provider cannot meet the required privacy guarantees. The link always opens the current authenticated member's own view.

## Verification

Run `bun run test src/lib/push.server.test.ts src/hooks/use-pull-device.test.tsx` and `bun run test:db tests/db/pull-delivery.test.ts`. These use fake transport, browser stubs, a deterministic dispatch clock and an isolated cluster. No real notification is required.

For a separately authorized test, enroll only test account B on device 2. Keep account A on device 1 subscribed to the project but outside this category. Confirm exactly one active B alias and no matching A subscription. Have A open a controlled pack depicting B. Verify no early delivery and no names, counts or artwork on the lock screen. After grace, expect B alone to see “Someone pulled you.” and “See your latest activity in You.” Open it on B, return from a card, then open the same URL after switching to A and signing out. Neither case may show B's history. Repeat on fresh fixture days with a read before dispatch, a revoked link, permission loss, offline logout, quiet hours and two simultaneous scheduler calls. Verify no duplicate delivery, no message to A and no changes to any other push category. Record only test outcomes and aggregate counts. Production activation requires a separate operator decision.
