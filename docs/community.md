# What’s Happening operator guide

[Member experience](community-product.md) · [Who pulled you](pull-activity.md) · [Independent delivery](pull-delivery.md)

## Release boundary

Review and merge, database installation, app deployment, activation and verification are separate steps. Doug owns the merge and production steps. Rehearse only on a disposable or isolated project with synthetic accounts and all outbound delivery disabled. Do not run the SQL below on a live project as part of a PR.

Apply the normal history through Drizzle journal entry `0016_community` after entries 0014 and 0015. The timestamped Supabase copy is a mirror. The disposable cluster deliberately uses the journal for these entries. Never seed from pack history, the trade feed, holdings or private receipts. Refresh generated Supabase types through the normal generator on the migrated staging schema. Until generation the server declares only this RPC's signature locally.

Check the result as database owner.

```sql
SELECT to_regprocedure('public.community_request(uuid,timestamptz,jsonb,uuid)');
SELECT enabled, since, reactions, trades, pilot IS NULL AS all_members
FROM community.rollout WHERE singleton;
SELECT count(*) FROM community.approvals;
SELECT enabled, since FROM pull_activity.rollout WHERE singleton;
SELECT tablename FROM pg_publication_tables WHERE schemaname='community';
SELECT relname FROM pg_class WHERE relnamespace='community'::regnamespace
  AND relkind='r' AND NOT relrowsecurity;
SELECT rolname, has_schema_privilege(rolname,'community','USAGE') AS schema_access,
  has_function_privilege(rolname,
    'public.community_request(uuid,timestamptz,jsonb,uuid)','EXECUTE') AS request
FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role');
```

Expect three false switches, a null start and `all_members=true` (the pilot array is NULL). Expect no approvals, no publications, no tables without RLS and no schema access. Only service_role may execute the public RPC among those roles. Keep community outside exposed schemas, Realtime and browser clients. Verify Stage 1 in-app status independently. Inspect the deployed server bindings for `PULL_PUSH_ENABLED` and provider verification separately with the delivery guide. Do not change either to roll out or stop this feature.

Both POST handlers use the verified pass and issuance time and verify any Supabase bearer. The read-only getCommunitySummary accepts only the summary action. Private, no-store responses are validated against the allowlist in `src/lib/community.ts`. Reject cross-origin browser calls. Exclude server functions from worker/CDN caches, recording and request-body logging. Inspect the deployed worker and network separately. Never put a key in a URL. The Vault SSR allowlist stays unchanged.

## Which deals qualify

Only the first write of a fresh verified member’s current New York pack can create private evidence. A trophy needs an approved label, a matching completed collection on the actual secret slot and the same collector's newly earned trophy. A market trophy alone cannot qualify. The next choices are a rolled Mythic, a rolled Legendary and a nonduplicate approved Hero Art card. Ties use original deal order. A duplicate Mythic beats a Legendary. Held levels and roster finishes never count. Mythic and Legendary are 0.5% and 3.5% per secret roll. No odds change.

One restricted, unknown or malformed slot vetoes the entire pack. An unclassified roster mint with a missing edition also fails closed. Offseason secret-only packs work. Trades or sales of the copy after the deal do not remove evidence. The UI waits for every turn on this device. The server proves the original deal, current eligibility and the exact preview confirmed by its owner. It cannot prove a human watched a flip. Unposted receipts and preview tokens expire at the next New York midnight. A later same-day replay can recover the invitation. Changing a label or identity invalidates consented copy.

Review stable collection IDs and short, safe labels separately with the commissioner. Leave the approvals table empty until verified. A label authorizes set completion copy. Hero Art requires an independent explicit boolean. Use psql variables bound to verified values only.

```sql
INSERT INTO community.approvals(collection,label,hero)
VALUES (:'reviewed_collection_id', :'approved_public_label', false)
ON CONFLICT (collection) DO UPDATE SET label=excluded.label;
INSERT INTO community.approvals(collection,hero)
VALUES (:'reviewed_hero_collection_id',true)
ON CONFLICT (collection) DO UPDATE SET hero=true;
```

The trade trigger observes a newly accepted offer and both exact snapshot sides at settlement. Both distinct traders must already consent and belong to the live audience. An active visible Trade event and safe contents on both sides are required. There is one slot per unordered pair per day, even after removal. The public Trade record is independent. Opting out retires the consent generation and shared items. Re-enrollment only affects later settlements.

## Staging rehearsal and rollback

1. With switches off, exercise a held pack, ordinary pack, trophy, guest conversion, trade and private receipt. Confirm no community entries or inserted evidence. Verify the current build against a migrated database before enabling.
2. For three consenting test members, bind psql variables to their verified UUIDs. Set a prospective boundary. An empty pilot array admits nobody. NULL admits all eligible members. Avoid NULL during the small pilot.
3. Test the invitation and read-only week first. Then enable reactions and verify the three-person journey. Finally verify Trade visibility and turn on its source separately. Check both sharing preferences start off.

```sql
UPDATE community.rollout SET pilot=ARRAY[:'member_a',:'member_b',:'member_c']::uuid[],
  since=clock_timestamp(), enabled=true, reactions=false, trades=false WHERE singleton;
-- Only after read-only verification
UPDATE community.rollout SET reactions=true WHERE singleton;
-- Only after the independent swap checks
UPDATE community.rollout SET trades=true WHERE singleton;
```

- On A, leave the last slot down. On B, check that no story appears. Finish A’s recap, cancel the preview, verify no post and open Share pack independently. Reopen the preview, verify the audience and exact sentence, confirm twice on a delayed connection and replay on another device. Expect one headline. A second mid-reveal device must finish its own recap. Retry across midnight and confirm no post for another day.
- With empty inventory on B, read and choose Frame it. C chooses Cheer. Check the author cue and breakdown on A, change B to Sign it and remove it. No self reaction or reactor list. Withdraw on A while B has the sheet open. Check B cannot save or recover the row. Repeat with a guest, account switch during authentication, foreground restore, expiry and offline mode. Inspect HTML, history, caches, logs and requests for stale identity, card art and private data.
- Save trade consent on just one side, then on both. Accept a fresh swap after each step. Repeat with a hidden set and a reversed pair. Turn sharing off, verify the post and reactions vanish and the original trade survives. Turning sharing back on cannot revive it.
- Run empty, four-day-old single story and 30-story weeks with tied times and removal while paging. Test Back, swipe, Escape, keyboard, focus, VoiceOver and TalkBack, 200% type, reduced motion, landscape and safe areas. Time an unaided one-handed reaction from first paint to success. Simplify if over ten seconds. Automated taps cannot establish comprehension.
- Pause with a visible post. Verify **You → Personal → Community sharing** still offers withdrawal for affected members and discovery stops. Re-enable for the same isolated group and verify no resurrection. Changing the pilot, changing the enabled start or re-enabling starts a fresh audience and clears trade permissions. Widen only through a deliberate pilot change. End the rehearsal with all switches off.

Stop the affected source immediately for a leak, spoiler, failed withdrawal, duplicate or gameplay regression. When uncertain disable community. A reactions-only stop removes choices and hides controls and totals. Stopping the trade source retires previous trade stories and hides enrollment. Existing enrolled members can still opt out. Stopping community stops discovery, posting and capture. Foreground results are revalidated or cleared within 60 seconds. A previous viewer may already have seen or saved a headline.

```sql
UPDATE community.rollout SET reactions=false WHERE singleton;
UPDATE community.rollout SET trades=false WHERE singleton;
UPDATE community.rollout SET enabled=false WHERE singleton;
```

Keep private tables restricted. Do not revert deals, odds, transfers, trophies or Stage 1. Investigate sanitized SQLSTATE warnings containing “Community capture unavailable” in restricted staging logs. A failed capture leaves a gap. Never reconstruct it. At 45 write attempts per member per minute, including previews, wait for the next window and refresh. On ambiguous writes re-read canonical state. A withdrawn or stale key is unavailable.

## Withdrawal, access and retention

Only the database owner acting for an authorized commissioner may run a takedown. Use the opaque key from a verified report. Never paste private data into public issues.

```sql
SELECT community.hide(:'reported_story_key'::uuid,'safety');
SELECT kind, count(*) FROM community.stories
 WHERE published_at IS NOT NULL AND hidden IS NULL AND expires_at>now() GROUP BY kind;
SELECT count(*) AS expired_waiting FROM community.stories WHERE expires_at<=now();
SELECT community.purge(250);
```

Counts describe stored rows, not verified readership. Hiding erases the rendering references and reactions and keeps the source slot consumed. Active identity loss, account reassignment and code rotation retire posts, reactions, consents and cursors. For a verified merge, retire the old collector before transferring ownership in the authorized account procedure. Never transfer community rows. Ordinary sign-out clears the device view. It does not remove posts. A collector who lost a binding must present the currently linked account after replacement.

Schedule the last command as a restricted database-owner job every 15 minutes before activation. No scheduler is installed by this migration. Each call handles at most 250 expired stories, 250 cursor positions and 250 stale rate-limit rows. Repeat on backlog and check counts, including positions and limits. Removal of a story cascades its reactions and null-choice retry versions. Cursor positions expire after one hour, rate windows after a minute. The server cuts off access at the start of publication day plus seven calendar dates in America/New_York even if cleanup is late. Consent and retirement boundaries persist for the account lifecycle.

## Evaluate the pilot

Start measurement after a stable configuration. Compare 14 full league days before and after with the same consenting panel and weekdays. Note launch night, party-only events and outages separately. Use voluntary daily tallies or approved aggregates only. Keep missing results unknown. Avoid tracking SDKs, exported identities, viewer graphs and card logs.

Count each verified opener once per day. A return requires a later foreground visit that day after at least 30 minutes inactive. Another route in the same visit does not count. Report returning opener-days over eligible opener-days for each window, percentage-point change and distinct returning people. Database opens alone cannot prove return visits.

Also report distinct readers over eligible members, readers returning on another day within seven days over first readers with that follow-up, stories reacted to within 24 hours over fully observed stories, and median weekly distinct authors. Record failed deals, completion, accidental posts, confusion, failed withdrawal and days with no activity.

Consider expansion only with zero safety incidents, at least 10 contributors and 50 eligible opener-days per window, a lift of at least five percentage points, three distinct repeat readers and three distinct authors in each pilot week. Extend or call smaller samples inconclusive. For sparse posting investigate eligibility, invitation visibility and sharing comfort. For few reactions test the picker. For flat returns test the Clubhouse cue. This small comparison does not establish cause.

## Synthetic walkthrough

The [review set](../.factory/evidence/stage2-community/shots/review/compare.md) compares the pass with main. The following frames use mocked responses only. The factory resizes the same Chromium page to check the open drawers during reflow. A viewport edge can cut across a scrollable drawer. Check that the remaining actions can be reached by scrolling within the sheet.

| Screen                                                                             | What to inspect                                               |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| [390px recap](../.factory/evidence/stage2-community/shots/review/recap.jpg)        | Before, after, exact preview, return cue                      |
| [Reactions](../.factory/evidence/stage2-community/shots/review/reactions.jpg)      | Busy week, selected camera pose, author breakdown, withdrawal |
| [Quiet and paused](../.factory/evidence/stage2-community/shots/review/week.jpg)    | Empty week, older lead, enrollment off, withdrawal entry      |
| [320 × 568](../.factory/evidence/stage2-community/shots/review/narrow.jpg)         | Preview, long trader names, picker, 200% text                 |
| [740 × 360](../.factory/evidence/stage2-community/shots/review/landscape.jpg)      | Short landscape viewport and 200% text                        |
| [1280 × 800](../.factory/evidence/stage2-community/shots/review/wide.jpg)          | Clubhouse before and after, busy week and picker              |
| [Wide recap](../.factory/evidence/stage2-community/shots/review/desktop-recap.jpg) | Recap before and after, consent, 200% text                    |

Use the checked-in task in a clean worktree with the repository’s normal test configuration. The scene-limited run refreshes only the community scene and preserves other files. Check the current run’s output before relying on existing captures. Inspect the raw journey frames under `shots/after/journey` alongside the paired captures. The linked panels collect selected frames for review. The 390px scene includes the reflow sequence, a 30-story fixture, a late removal and timing from the first automated reaction tap through selection. This measures UI response only. Keep these fixtures in the test runner.

```sh
FACTORY_SHOT_VIEWPORTS=390 node .claude/factory/shots.mjs stage2-community --scenes community --base d43b6d4028e96030e2cd9c640a580b81826bdf75
```
