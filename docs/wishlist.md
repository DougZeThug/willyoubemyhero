# Private wishlists and trade matches

Everything starts off. No seed, live verifier, scheduler, provider credentials or deployment is part of this change. Work through this guide first with a disposable database and synthetic verified volunteers. The SQL below is for the database owner in a restricted console. Never give a browser, anonymous role or member direct access. Treat the mapping report and pilot IDs as private.

## Manage Stage 3 in the app

After 0019, apply the reviewed 0020_wishlist_management migration through the normal deployment process. It adds a revision and a service-only management function. It leaves switch values and the pilot unchanged. On a fresh install, verify all four switches are off and the pilot is empty.

Sign in with your named admin account and open **Menu → Admin console → Features**. The existing link on **You** also works. A shared event PIN still opens event tools. Feature Management requires an active event, a signed-in admin and a matching account-bound console session. If you previously used the PIN, lock the console, leave the page and reopen it while signed in. If verification fails, refresh after checking access and the migration. A failed read is never proof of a pause.

1. Check **Pilot setup**. If necessary, use **Event → Navigation** to check Trade visibility. Keep all switches off while preparing the pilot.
2. Choose consenting **Pilot members**, review the group and confirm. Changing the group rotates the audience, resets matching consent and retires previous approvals and dependent wishes. Merely reordering the same members changes nothing.
3. Open **Print & set approvals**. Review each released print, including its collection and identifier. **Searchable names** discloses the reviewed display names even without spares. **Set matching** approves a separate label and the selected set membership only. Review Hero Art explicitly across collections. Exclude any uncertain print. Review the audience and selection before publishing. Revoke a label to withdraw that permission and remove dependent wishes.
4. After independent approval, turn on **Private wishlists**, then **Trade matching**, then **In-app notices**. Each change needs confirmation. Members opt in separately. The operator must still arrange the sweep below for background evaluation. **Device alerts** stays locked until a separate targeting review and implementation. No scheduler or provider is configured by this screen.
5. Turning off an earlier step pauses dependent steps. **Pause all** shuts down all four features and cancels unsent work while keeping saved wishes, sent offers and settlement protections intact. Refresh to verify. A stale confirmation from another tab cannot restart the pilot. If the console is unavailable use the owner recovery procedure below.

## Verify the installation

1. Confirm the Drizzle journal places 0018_wishlist after 0017_noop_apply_community and that the new snapshot points to 0017. Apply through the normal reviewed migration path only. The test cluster replays the older Supabase history, skips the three mirrored activity, delivery and Community migrations, then reads the journal from 0012. No mirror of 0018 is needed.
2. Before activation verify the schema, grants and disabled rollout. The two privilege checks should be false for each public role. Only service_role has execute on the public dispatcher. The tables should have RLS and no Realtime publication.
3. The signed member session supplies the actor and issue time. Account bearers must agree with it. The current active event, archive, hidden Trade row, reachability, opt-in generation and allowlist are checked in Postgres. No Stage 1 or 2 table, opt-in or posting action is needed. Keep those switches unchanged while exercising each Stage 3 switch independently.

```sql
select * from wishlist.rollout;
select role_name,
 has_schema_privilege(role_name,'wishlist','usage'),
 has_function_privilege(role_name,'public.wishlist_request(uuid,timestamptz,uuid,jsonb)','execute')
 from (values ('anon'),('authenticated'),('service_role')) roles(role_name);
select tablename from pg_tables where schemaname='wishlist' and not rowsecurity;
select * from pg_publication_tables where schemaname='wishlist';
select tgname from pg_trigger where tgname like 'wish_%';
select to_regprocedure('wishlist.sweep(integer)'), to_regprocedure('wishlist.cleanup()');
```

## Commissioner review

Configure the consenting verified audience first. No wildcard is supported. Rotate audience on a membership expansion and review labels again. Treat the audience ID as identifying this precise pilot. Rotate it only with core and matching paused. Never roll it back to a prior value. Old handles and matching consents cease to qualify.

```sql
update wishlist.rollout set core=false, matching=false, notices=false, delivery=false,
 audience=gen_random_uuid(), pilot=array['<member-uuid>'::uuid,'<second-member-uuid>'::uuid] where singleton;
select id,label from public.secret_collections where active order by id;
select id,name,collection from wishlist.specials() order by collection,name,id;
```

There is no automatic Hero Art classification. Have the commissioner verify the actual print IDs against collection metadata. A series can span several stable collection IDs or just individually verified prints. Never infer it from art, names, folders or grade. No live mapping has been checked. A missing approval leaves that discovery path closed.

A **search** approval publishes exactly the display label to the verified pilot even with zero suppliers. Adding a set subtitle to a search label discloses that link too. Resolve duplicate labels explicitly. A **set** approval makes the set label followable and allows someone with a live match to infer that print belongs to it. It does not publish individual titles in search. Any special watch and the existing named Trade encounter may use the existing Trade name even without a search label. They confer no permission to publish a set or see art. Party draw restrictions still apply separately.

Preview creates private drafts only, expiring in an hour. The three input lists below are placeholders. The boolean arguments to batch include unsorted prints and generate individual name approvals respectively. Pass false for the latter to approve only the reviewed set. For exact display subtitles, use individual previews. Inspect all rows of the returned IDs. Exclude any questionable title or association, rerun the preview and confirm only the intended snapshot. Do not approve an automatic batch from the raw report.

```sql
select * from wishlist.batch(array['<collection-id>','<another-id>'],false,
 array['<excluded-uuid>'::uuid],false,'<reviewed series label>');
select * from wishlist.batch(array['<collection-id>'],true,'{}'::uuid[],true,null);
select wishlist.preview(array['<print-id>'::uuid],'search','<approved distinguishing label>');
select wishlist.preview(array['<print-id>'::uuid,'<other-print-id>'::uuid],'set','<approved set label>');
select * from wishlist.report where id=any(array['<preview-id>'::uuid]) order by id,print;
-- Only following review and explicit authorization
select wishlist.publish(array['<approved-preview-id>'::uuid],'PUBLISH REVIEWED LABELS');
select id,effect,label from wishlist.cleared where id='<approved-preview-id>';
-- Withdraw the named grant and dependent wishes
select wishlist.revoke_batch(array['<approved-preview-id>'::uuid]);
```

Changed titles, changed membership, missing art, future launches and inactive records cannot inherit a search result. Recheck all membership whenever a collection changes. New prints require another reviewed mapping. A zero draw weight alone does not prohibit trading.

## Pilot sequence and incident response

Run one step at a time with separate sign-off. Verify an empty account, a complete roster and a collector with only spares. Compare with Community and private pulls independently off and on. Test both installation orders on isolated copies when a peer migration changes.

```sql
update wishlist.rollout set core=true where singleton;
-- Verify private saves on two phones, removal and direct access while Trade is hidden.
update wishlist.rollout set matching=true where singleton;
-- Each volunteer must choose Find trades and Turn on matching.
select count(*) as enrolled from wishlist.enrolled;
update wishlist.rollout set notices=true where singleton;
select wishlist.sweep(25);
```

Only the original dealer's acknowledged daily revision can generate the receipt line. Torn deals suppress automated visibility. The current app has no original recap slot for late party grants. Defer these until the next New York day. Never use a highlight post or a device's local progress as authority. Receiving a copy deletes the exact wish immediately, even when the collector later loses it. Continuing watches survive. The ordinary Trade button still names that copy. A suggested trade names the lowest safe free grade. The recipient must accept. Consent withdrawal does not undo pending offers or disable the private keeper check.

If matching, art, ownership, keeper protection or contact is unsafe, stop matching and delivery immediately. For a notice-only incident pause notices and delivery. Pause core if the issue concerns discovery or saves. Members with private data can open /players/trade?wishlist=1 to withdraw or remove. Do not rewind the pack, delete inventory, alter pending offers, stop Community or disable private pulls. Keep the settlement guard installed. Investigate in a restricted console without logging names, handles or payloads. Re-enable only after independent verification and renewed review.

```sql
update wishlist.rollout set delivery=false, notices=false, matching=false where singleton;
update wishlist.outbox set status='cancelled' where status in ('ready','claimed');
-- For a discovery incident as well
update wishlist.rollout set core=false where singleton;
```

## Availability and retention

If approved, schedule the owner-only sweep in the database every five minutes, repeating small batches as needed for the allowlist. No public HTTP scheduler is exposed. Without the job, reads reconcile current supply, so a short availability window may be missed. Saving and joining establish a baseline. A second supplier does not start a new episode. After disappearance wait 30 minutes for rearming. Unresolved reveals are unknown. A rendered row acknowledges only the episode handles from that read. A pending offer, opt-out, fulfilled wish or removed supplier can immediately make a lead ineligible.

Run cleanup hourly and after event close. Repeat until expired entries are gone. Review counts only. The rate buckets reset hourly. Save, search, match, notice and focus handles expire after 10 minutes. Reveal revisions expire at league midnight. Hides and declines end after seven days, cancellations at midnight. Sent retry records remain seven days. Offer protections last through pending status and seven days after resolution. Approval drafts last one hour, withdrawn grants one day. Active labels and mappings last until revoked or invalidated. Active wishes last until acquisition, withdrawal or retirement. Event change retires roster wishes and consent. Identity cutovers remain until participant deletion to reject old sessions. Per-watch baseline lasts for current consent, or until wish deletion. Unseen episodes expire after 24 hours. Fake installations expire with proof or withdrawal and dispatch records within 24 hours. The rollout row remains until decommissioning.

```sql
select wishlist.cleanup();
select count(*) from wishlist.handles where expires<=now();
select count(*) from wishlist.outbox where expires<=now();
select count(*) from wishlist.protected p join public.trade_offers o on o.id=p.offer where o.status='pending';
```

## Isolated device rehearsal

Live device enrollment is deliberately unavailable. Keep delivery false. The existing Progressier path is pinned to private pulls, its alias and /you destination. Never overwrite it, install a second worker, reuse permission or redirect its queue. No real sends are supported. A separate review must prove unique trusted current installation, session, category, project, provider and destination targeting before adding any live adapter. Exclude /_serverFn and /api from service worker, CDN, request and error caches. Test the deployed cache configuration independently.

1. In an isolated database and fake adapter only, use two synthetic accounts A and B on different phones. Confirm baseline spares are quiet. Test neither category, pull only, wishlist only and both with fake proofs. Revoke one category and verify the other remains unchanged. Switch A to B while a sheet is open and refuse old proof. Recheck unsupported browsers, iOS install state, denial, pending verification, expiry and revocation before any live trial.
2. Use a simulated clock. Advance 15 minutes, test 9 p.m. to 9 a.m. America/New_York across both DST boundaries, then remove supply or mark seen. Recheck before leasing and consuming. A lease lasts two minutes and allows up to three safe pre-handoff attempts. The database claim and consume functions and the TypeScript adapter form the test contract. They are not connected to a production transport. A logical digest is capped per installation and league day. Ambiguous acceptance stays unknown. Never replay it. Already accepted messages cannot be recalled.
3. Confirm only “Trade update” and “A card on your wishlist may be available.” with /players/trade?wishlist=1. No identities in routes, logs or lock-screen content. A stale result must require a new decision. Do not enable on the strength of mock tests.

## Four-week decision

Recruit at least ten consenting collectors. Hold Community and alert policy stable for 14 baseline days and 14 matching days with push off. Annotate outages, promotions, events and parties. Repeat the baseline after a material change. Use a consented manual diary and anonymous daily aggregates only. Do not export identities, pair lists, wishes, titles, times, inventory or offer terms.

Count each accepted trade between panel members once when both acquired at least one eligible print they lacked immediately before settlement. Report unknown without prospective evidence. Divide by panel foreground member-days in New York and multiply by 100. Report people, raw numerators and denominators for each period. Also tally unique savers, matching volunteers, reciprocal suggestions, one-way use, drafts, sent, accepted and returns after availability. Separate manual and suggested trades, special, mixed and roster outcomes, and exact, set and broad with one classification per settlement. Count seven-day lead coverage among wishers with complete follow-up. Track same-day returns after a pack following at least 30 minutes away under the Community definition.

Expand only with zero incidents, at least 50 member-days in each window, three different mutually useful pairs and a gain of two useful settlements per 100 member-days. Extend a small sample. Before/after differences do not establish causality. Watch five collectors including a complete-roster owner find their own desired print and follow a set. Ask them to describe visibility, why a partner appeared and what stays behind. Have them leave without sending. Resolve missing approvals separately from lack of supply. Check keeper clarity when leads do not become offers.

## Synthetic query measurement

Run `WISHLIST_PLAN=1 bun run test:db wishlist --silent=false` against the disposable cluster. One execution of `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF) SELECT * FROM wishlist.edges($1)` with one supplied print and 1,001 verified standalone watchers produced a Function Scan, 1,001 rows and one loop. Planning took 0.038 ms and execution took 245.924 ms on the shared test host. The separate page assertion returned three people. These are synthetic timings for that SQL function, excluding application and network overhead. A sheet open uses one state POST and, when joined, one matches POST. A deliberate match open uses one prepare POST and the two normal Trade spare queries. There is no member-by-member client scan. Recheck plans with a realistic inventory mix before enlarging the pilot.

Every change to the pilot array rotates the audience and clears consent, installations and outstanding action handles. Reapprove the labels for the new audience. A changed preview must be prepared again. After an uncertain matched Send the client checks the actor’s original key under the participant lock. An outcome read cannot create a second offer. If no offer was committed, the server retires that key so a delayed Send cannot succeed. A live draft can receive a replacement key for the same deal until its original expiry, up to 30 times per hour per member. Repeating the status check returns the same replacement. The builder keeps edits and requires a fresh Review and Send. Review checks last-copy warnings for the selected copies on the server, even for two unowned titles with identical names. If the match changed or expired, return to Wishlist for a fresh suggestion. A missing or expired status record leaves the outcome unknown. Check Sent before starting again.
