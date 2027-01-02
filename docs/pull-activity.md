# Who pulled you

## Rollout

1. In an isolated staging project, apply the existing baseline and run the Drizzle migrations through `0014_pull_activity.sql` and `0015_pull_delivery.sql` in journal order. Lovable uses the Drizzle journal. Verify that `SELECT to_regprocedure('public.pull_summary(uuid)'), to_regprocedure('public.pull_history(uuid,uuid,uuid,uuid)');` returns both functions before deploying the app. Regenerate Supabase types if the schema changes. Keep the private schema out of Data API exposed schemas and realtime publications. No historical rows are imported.
2. Deploy the matching application to staging. With the singleton disabled, verify an ordinary pack and the existing You page. Keep outbound delivery disabled. The [delivery guide](pull-delivery.md) covers the independent server settings, enrollment proof, worker and stop procedure.
3. Review links with a league administrator. Roster prints use the participant attached to the roster slot. In the special-card catalogue, open **Review cards without featured people**. Inspect the actual public art. Under **People featured**, check each directly depicted member against the verified identity, including the ID when names coincide. Confirm that mentioning a pull is safe. Leave party, unreleased and ambiguous prints unlinked. A search tag, pet, cameo or team name is insufficient. Save, reopen and check the selection. Resolve conflicts by rereading the latest choices. Check a team, a standalone collector, a same-name pair and a restricted card before going wider.
4. Once approved for that environment, start in-app tracking as the database owner. The timestamp is the first launch boundary. A second run preserves it.

```sql
UPDATE pull_activity.rollout
SET enabled = true, since = coalesce(since, clock_timestamp())
WHERE singleton RETURNING enabled, since;
```

A fresh member deal creates one receipt per other eligible depicted member. Each eligible position contributes one pull. Historical totals start at launch. Current holders can include older copies. An ordinary trade can change the holder count alone. League days start at midnight in America/New_York. No provider is contacted in the pack transaction.

## Acceptance on two devices

Use only staging accounts, a controlled pack fixture and mock delivery until an isolated send is separately authorized. Designate A as a verified collector and B as the depicted member. Keep C as an unrelated control. Start with a known empty history and no enabled push categories.

- On device 1, A opens a pack with two eligible B slots. Close before flipping, resume and replay. On device 2, B sees one anonymous story, two pulls and one distinct collector. C sees none. Check that a guest claiming an old pack, a self-pull and a private card add nothing.
- Leave You without opening the story. Check the dot. Open the story, then recheck B on the other device. Confirm only the presented page clears. Keep an older page unread and deal another pack during the read. Check both survive. Try a failed read, retry and switch users while loading.
- With A's sharing turned on, deal a new qualifying pack. B sees A only on the new story. Turn sharing off, refresh B, then turn it back on. Both earlier stories stay anonymous. Test the indicator independently. Check B sees their own edition in the viewer and no protected details for an unowned print. Open a deep link as C and as a guest.
- Remove an approved special link and refetch. Its slots, corresponding unread cue and pending delivery eligibility vanish. Adding it again only credits future deals. Check a pack containing another eligible slot still shows the other slot.
- Check phone Back, Escape, close, restored scroll, large text, reduced motion and quiet mode. Hand the phone to a person without instructions. Let them find the story. Ask who can see their own name. Rework the explanation if either answer is unclear.

## Pause and recovery

Stop outbound processing first using the delivery guide. To pause the in-app feature and recording, run as owner and let existing requests settle.

```sql
UPDATE pull_activity.rollout SET enabled = false WHERE singleton;
```

Keep the migrations in place. No cards, ownership or previous receipts need to be deleted. Re-enabling preserves the initial date and leaves a gap for any pause. Investigate warnings containing “Pull activity unavailable for one deal” in restricted database logs. A failed secondary write is rolled back while the pack proceeds. Reproduce the SQLSTATE in staging and correct the fault before resuming. Do not guess missing history from inventory, move a pack back to an unopened state or replay old alerts. Document any coverage gap. Correct a wrong special link by removing it, then verify privacy before enabling the right one. Only a separately verified identity merge can justify consolidating distinct member records.

## Collector identity changes

A guest handoff creates no new credits. Existing account code rejects a conflicting player link, so an attempted switch must never move a collector’s history. If an operator independently verifies and consolidates a standalone collector into a player, lock both identities, check the card links, remove doubtful links, and complete the identity and inventory transfer in the same transaction as the following step. After retiring the old collector and verifying the active destination, the owner calls `pull_activity.consolidate(retired_collector_id, verified_player_id)` before committing. This private helper handles pull facts alone. It merges duplicate team credits and drops self-pulls. Newly transferred subject history gets fresh receipts marked seen. Where the destination already had a receipt for the pack, its read state stays intact. If only the collector changes, the existing recipient keeps their receipt and read state. That pull becomes anonymous and can still qualify for the recipient’s usual alerts while unread. It never transfers memberships, ownership, consent or device registration. Check the resulting histories and roll back on any mismatch. Never infer a merger from a shared phone, nickname or account conflict.

## Two-week pilot

Collect an optional daily check-in from a small eligible panel for a comparable baseline and for 14 days with the feature enabled. Keep only a random panel code and four yes/no answers per league day (eligible, opened a pack, came back, opened history). Define a return as a fresh foreground visit later that same day after at least 30 minutes inactive following a pack. Count a person once per day. Report missing check-ins. Delete the coded rows after aggregation. Keep names, card IDs, device IDs, activity details and relationships out of analytics.

| Question                    | Numerator                                                                           | Denominator                                     |
| --------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------- |
| Did pack openers come back? | Eligible pack-opener days with a return                                             | Eligible pack-opener days with responses        |
| Did members discover it?    | Distinct eligible respondents opening history                                       | All distinct eligible respondents in the pilot  |
| Did they come back to it?   | First-week openers who opened history on a later day within seven days of first use | First-week openers with seven days of follow-up |

Report raw counts alongside fractions. If baseline data is missing, report it as unavailable. Compare weekdays and note any release or party that might have influenced the result. This small pilot can guide changes without establishing causation.
