-- Only the service dispatcher below crosses this boundary. Nothing is published.
create schema if not exists wishlist;
revoke all on schema wishlist from public,anon,authenticated,service_role;

create table if not exists wishlist.rollout(
 singleton boolean primary key default true check(singleton),
 core boolean not null default false, matching boolean not null default false,
 notices boolean not null default false, delivery boolean not null default false,
 pilot uuid[] not null default '{}', audience uuid not null default gen_random_uuid()
);
insert into wishlist.rollout(singleton) values(true) on conflict do nothing;

create table if not exists wishlist.accounts(
 actor uuid primary key references public.participants on delete cascade,
 generation uuid not null default gen_random_uuid(), cutover timestamptz not null default '-infinity',
 verify_account boolean not null default false,
 event_id uuid, audience uuid, consent uuid, changed timestamptz default now(), checked timestamptz
);
create table if not exists wishlist.limits(
 actor uuid references public.participants on delete cascade, bucket text, began timestamptz,
 uses int not null, primary key(actor,bucket)
);
create or replace view wishlist.season as
 select id, status<>'archived' and not ('trade'=any(nav_hidden))
 and not exists(select from public.event_archive_snapshots where event_id=e.id) as trading
 from public.events e where active order by year desc limit 1;

create or replace view wishlist.members as
 select p.id, btrim(p.name) name, r.audience,e.id event_id,
 r.core and p.id=any(r.pilot) and coalesce(e.trading,false) live,
 r.matching, r.notices, a.generation, a.cutover, a.verify_account,
 case when a.event_id=e.id and a.audience=r.audience then a.consent end consent
 from public.participants p cross join wishlist.rollout r left join wishlist.season e on true
 left join wishlist.accounts a on a.actor=p.id
 where p.active and p.name ~ '[^[:space:]]' and p.name !~ '[[:cntrl:]]'
 and (exists(select from public.member_codes where participant_id=p.id and claimed_at is not null)
 or exists(select from public.account_identities where participant_id=p.id));

-- Special print identity never leaves this schema in a search or match response.
create or replace function wishlist.specials() returns table(id uuid,name text,collection text)
language sql stable set search_path=pg_catalog as $$
 select c.id,c.name,c.collection from public.secret_cards c
 where c.active and public.card_is_out(c.goes_live_at) and c.art_path ~ '[^[:space:]]'
 and c.name ~ '[^[:space:]]' and c.name !~ '[[:cntrl:]]'
 and (c.collection is null or exists(select from public.secret_collections s where s.id=c.collection and s.active))
$$;
create or replace view wishlist.roster as
 select ep.id,p.name||' · Roster' as label from public.event_participants ep
 join public.participants p on p.id=ep.participant_id join wishlist.season e on e.id=ep.event_id
 where p.active and not p.is_collector and p.name ~ '[^[:space:]]';

-- A reviewed series can span collections. Never expand it by the current set name.
create table if not exists wishlist.approval(
 id uuid primary key default gen_random_uuid(), audience uuid not null,
 effect text not null check(effect in ('search','set')), label text not null
 check(length(label) between 1 and 120 and label=btrim(label) and label !~ '[[:cntrl:]]'),
 published timestamptz, withdrawn timestamptz, created timestamptz not null default now()
);
create unique index if not exists distinct_labels on wishlist.approval(audience,effect,lower(label))
 where published is not null and withdrawn is null;
create table if not exists wishlist.mapping(
 approval uuid references wishlist.approval on delete cascade,
 print uuid references public.secret_cards on delete cascade, name text not null, collection text,
 primary key(approval,print)
);
create index if not exists by_print on wishlist.mapping(print);
create or replace view wishlist.cleared as
 select a.id,a.label,a.effect,m.print,m.collection from wishlist.approval a
 join wishlist.rollout r on r.audience=a.audience join wishlist.mapping m on m.approval=a.id
 join wishlist.specials() c on c.id=m.print and c.name=m.name and c.collection is not distinct from m.collection
 where a.published is not null and a.withdrawn is null;

-- Operator-only. Preview is also the mapping report. Explicit ids are exclusions
-- by omission. Each search label names one print, a series names a fixed cohort.
create or replace function wishlist.preview(_prints uuid[],_effect text,_label text) returns uuid
language plpgsql set search_path=pg_catalog as $$
declare k uuid;
begin
 if cardinality(_prints) not between 1 and 500 or (_effect='search' and cardinality(_prints)<>1)
 then raise exception 'Review the selected prints'; end if;
 insert into wishlist.approval(audience,effect,label)
 select audience,_effect,_label from wishlist.rollout returning id into k;
 insert into wishlist.mapping select k,id,name,collection from wishlist.specials() where id=any(_prints);
 if not found or (select count(*) from wishlist.mapping where approval=k)<>cardinality(_prints)
 then raise exception 'Review the selected prints'; end if;
 return k;
end $$;
create or replace view wishlist.report as
 select a.id,a.effect,a.label,a.audience,r.pilot,m.print,m.name,m.collection,a.published,a.withdrawn
 from wishlist.approval a join wishlist.mapping m on m.approval=a.id
 join wishlist.rollout r on r.audience=a.audience;
create or replace function wishlist.publish(_batch uuid[],_confirm text) returns void
language plpgsql set search_path=pg_catalog as $$
declare n int;
begin
 if _confirm is distinct from 'PUBLISH REVIEWED LABELS' then raise exception 'Confirmation required'; end if;
 update wishlist.approval a set published=now() from wishlist.rollout r
 where a.id=any(_batch) and a.audience=r.audience and a.withdrawn is null and a.published is null
 and created>now()-interval '1 hour' and exists(select from wishlist.mapping where approval=a.id)
 and not exists(select from wishlist.mapping m left join wishlist.specials() c on c.id=m.print
 where m.approval=a.id and (c.name is distinct from m.name or c.collection is distinct from m.collection));
 get diagnostics n=row_count;
 if n<>cardinality(_batch) then raise exception 'Review a fresh snapshot'; end if;
end $$;

create table if not exists wishlist.wishes(
 id uuid primary key default gen_random_uuid(), actor uuid not null references public.participants on delete cascade,
 version uuid not null default gen_random_uuid(), created timestamptz not null default clock_timestamp(),
 roster uuid references public.event_participants on delete cascade,
 special uuid references public.secret_cards on delete cascade, series uuid references wishlist.approval on delete cascade,
 broad boolean check(broad), clearance uuid references wishlist.approval on delete cascade, encounter text,
 check(num_nonnulls(roster,special,series,broad)=1),
 check(num_nonnulls(clearance,encounter)=case when special is null then 0 else 1 end),
 unique(actor,roster),unique(actor,special),unique(actor,series),unique(actor,broad)
);

-- Restrict a catalogue export to the DB operator. Preview only the named
-- collections and optionally unsorted rows. Every exclusion is an actual ID.
create or replace function wishlist.batch(_collections text[],_unsorted boolean,_exclude uuid[],
 _search boolean,_series text default null) returns setof uuid language plpgsql set search_path=pg_catalog as $$
declare c record; ids uuid[]:='{}';
begin
 for c in select * from wishlist.specials() where (collection=any(_collections)
   or (_unsorted and collection is null)) and not id=any(_exclude) order by id loop
   ids:=array_append(ids,c.id);
   if _search then return next wishlist.preview(array[c.id],'search',c.name); end if;
 end loop;
 if _series is not null then return next wishlist.preview(ids,'set',_series); end if;
end $$;
create or replace function wishlist.revoke_batch(_batch uuid[]) returns void language plpgsql set search_path=pg_catalog as $$
begin
 update wishlist.approval set withdrawn=now() where id=any(_batch) and withdrawn is null;
 delete from wishlist.wishes where clearance=any(_batch) or series=any(_batch);
end $$;

-- A draft is all or nothing, even if a print is removed before confirmation.
create or replace function wishlist.invalidate_preview() returns trigger language plpgsql security definer
set search_path=pg_catalog as $$
begin
 update wishlist.approval set withdrawn=now() where id=old.approval and published is null;
 return null;
end $$;
create or replace trigger wish_preview after delete on wishlist.mapping
 for each row execute function wishlist.invalidate_preview();

-- A changed print needs another review even if the name is later changed back.
create or replace function wishlist.changed_print() returns trigger language plpgsql security definer
set search_path=pg_catalog as $$
begin
 delete from wishlist.mapping where print=old.id;
 delete from wishlist.wishes where special=old.id;
 return null;
end $$;
create or replace trigger wish_changed after update of name,collection,active,art_path on public.secret_cards
 for each row when((old.name,old.collection) is distinct from (new.name,new.collection)
 or not new.active or coalesce(new.art_path,'') !~ '[^[:space:]]') execute function wishlist.changed_print();

create table if not exists wishlist.handles(
 id uuid primary key default gen_random_uuid(),actor uuid not null references public.participants on delete cascade,
 scope uuid not null, purpose text not null, detail jsonb not null, expires timestamptz not null default now()+interval '10 minutes'
);
create index if not exists handle_owner on wishlist.handles(actor,scope,purpose);
create index if not exists handle_expiry on wishlist.handles(expires);
create or replace function wishlist.token(_actor uuid,_scope uuid,_purpose text,_detail jsonb)
returns uuid language sql volatile set search_path=pg_catalog as $$
 insert into wishlist.handles(actor,scope,purpose,detail) values(_actor,_scope,_purpose,_detail) returning id
$$;

create or replace view wishlist.inventory as
 select participant_id owner,'roster' kind,event_participant_id print,id copy,edition grade,
 public.card_edition_rank(edition) rank from public.card_copies
 union all select participant_id,'secret',secret_card_id,id,tier,public.secret_tier_rank(tier)
 from public.secret_card_pulls where participant_id is not null;
create index if not exists wish_owned_secret on public.secret_card_pulls(participant_id,secret_card_id);
create index if not exists wish_owned_roster on public.card_copies(participant_id,event_participant_id);

-- Any acquisition, including an intervening gain and loss while offline.
create or replace function wishlist.acquire() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 if new.participant_id is null or (tg_op='UPDATE' and old.participant_id=new.participant_id) then return null; end if;
 if tg_table_name='card_copies' then
   delete from wishlist.wishes where actor=new.participant_id and roster=new.event_participant_id;
 else
   delete from wishlist.wishes where actor=new.participant_id and special=new.secret_card_id;
 end if;
 return null;
end $$;
create or replace trigger wish_roster after insert or update of participant_id on public.card_copies
 for each row execute function wishlist.acquire();
create or replace trigger wish_special after insert or update of participant_id on public.secret_card_pulls
 for each row execute function wishlist.acquire();

create or replace function wishlist.retire() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare who uuid;
begin
 if tg_table_name='participants' then who:=old.id; else who:=old.participant_id; end if;
 if not exists(select from public.participants where id=who) then return null; end if;
 insert into wishlist.accounts(actor,cutover,verify_account) values(who,clock_timestamp(),tg_table_name='account_identities')
 on conflict(actor) do update set cutover=excluded.cutover,generation=excluded.generation,consent=null,
 verify_account=wishlist.accounts.verify_account or excluded.verify_account;
 delete from wishlist.wishes where actor=who;
 delete from wishlist.handles where actor=who;
 return null;
end $$;
create or replace trigger wish_member after update of active,is_collector on public.participants
 for each row when ((old.active,old.is_collector) is distinct from (new.active,new.is_collector)) execute function wishlist.retire();
create or replace trigger wish_account after delete on public.account_identities for each row execute function wishlist.retire();
create or replace trigger wish_link after update of user_id,participant_id on public.account_identities
 for each row when ((old.user_id,old.participant_id) is distinct from (new.user_id,new.participant_id)) execute function wishlist.retire();
create or replace trigger wish_code after delete on public.member_codes for each row execute function wishlist.retire();
create or replace trigger wish_replace after update on public.member_codes for each row when (
 (old.code_hash,old.created_at,old.participant_id) is distinct from (new.code_hash,new.created_at,new.participant_id)
 or (old.claimed_at is not null and new.claimed_at is null)) execute function wishlist.retire();

create or replace function wishlist.end_season() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 update wishlist.accounts set consent=null,generation=gen_random_uuid() where consent is not null;
 delete from wishlist.wishes where roster is not null;
 return null;
end $$;
create or replace trigger wish_season after update of active on public.events for each row when(old.active<>new.active)
 execute function wishlist.end_season();
create or replace trigger wish_start after insert on public.events for each row when(new.active) execute function wishlist.end_season();

create or replace view wishlist.active as
 select w.*,coalesce(r.label,a.label,c.name||' · Saved from Trade',
 'Any '||s.label||' I’m missing','Any special card I’m missing') label
 from wishlist.wishes w left join wishlist.roster r on w.roster=r.id
 left join wishlist.cleared a on a.id=w.clearance and a.print=w.special and a.effect='search'
 left join wishlist.specials() c on c.id=w.special and w.encounter=c.name
 left join (select distinct id,label from wishlist.cleared where effect='set') s on s.id=w.series
 where (r.id is not null or a.id is not null or c.id is not null or s.id is not null or w.broad)
 and not exists(select from wishlist.inventory i where i.owner=w.actor and
 (i.kind='roster' and i.print=w.roster or i.kind='secret' and i.print=w.special));

create or replace view wishlist.labels as
 select 'roster' kind,id target,label,id print from wishlist.roster
 union all select 'secret',id,label,print from wishlist.cleared where effect='search'
 union all select distinct 'set',id,label,null::uuid from wishlist.cleared where effect='set';

create or replace function wishlist.allowed(_actor uuid,_bucket text,_max int) returns boolean
language sql volatile set search_path=pg_catalog as $$
 insert into wishlist.limits values(_actor,_bucket,now(),1) on conflict(actor,bucket) do update
 set uses=case when wishlist.limits.began<now()-interval '1 hour' then 1 else wishlist.limits.uses+1 end,
 began=case when wishlist.limits.began<now()-interval '1 hour' then now() else wishlist.limits.began end
 returning uses<=_max
$$;

-- Every action handle carries this server-derived session and rollout scope.
create or replace function wishlist.context(m wishlist.members,issued timestamptz) returns uuid
language sql stable set search_path=pg_catalog as $$
 select encode(substring(sha256(convert_to(jsonb_build_array(m.id,m.generation,m.event_id,
 m.audience,m.consent,extract(epoch from issued))::text,'UTF8')) from 1 for 16),'hex')::uuid
$$;
create or replace function wishlist.encounter(_me uuid,_offer uuid,_pull uuid,_partner uuid)
returns table(print uuid,label text) language sql stable set search_path=pg_catalog as $$
 select c.id,c.name from public.trade_offers o join public.trade_offer_items i on i.offer_id=o.id
 join public.secret_card_pulls p on p.id=i.secret_pull_id
 join wishlist.specials() c on c.id=p.secret_card_id
 where o.id=_offer and o.status='pending' and i.secret_pull_id=_pull
 and _me=case i.giver_side when 'recipient' then o.proposer_id else o.recipient_id end
 and p.participant_id=case i.giver_side when 'recipient' then o.recipient_id else o.proposer_id end
 and not exists(select from public.secret_card_pulls where participant_id=_me and secret_card_id=c.id)
 union all
 select c.id,c.name from public.secret_card_pulls p join wishlist.specials() c on c.id=p.secret_card_id
 join wishlist.members m on m.id=p.participant_id and m.live
 where _offer is null and _partner<>_me and p.participant_id=_partner and p.id=_pull
 and not exists(select from public.secret_card_pulls where participant_id=_me and secret_card_id=c.id)
$$;

-- Batch the visible Trade and set controls without exposing a private print ID.
-- Preserve order and return the same null for unknown and unauthorized rows.
create or replace function wishlist.shortcuts(_me uuid,_scope uuid,q jsonb) returns jsonb
language sql volatile set search_path=pg_catalog as $$
 with requested as materialized (
  select v,n from jsonb_array_elements(q->'targets') with ordinality x(v,n) where n<=24
 ), series as (
  select distinct c.collection,c.id,c.label from wishlist.cleared c where c.effect='set'
  and exists(select from requested where v->>'collection'=c.collection)
  and exists(select from public.secret_card_pulls p join wishlist.specials() s on s.id=p.secret_card_id
      where p.participant_id=_me and s.collection=c.collection)
  and not exists(select from wishlist.labels l where l.kind='set' and lower(l.label)=lower(c.label) and l.target<>c.id)
 ), options as (
  select n,label,id as target,null::uuid as print,jsonb_build_object('kind','set','target',id,'label',label) detail
  from requested join series on collection=v->>'collection'
  union all
  select n,label,null,print,v||jsonb_build_object('action','source','print',print,'label',label)
  from requested cross join lateral wishlist.encounter(_me,(v->>'offer')::uuid,(v->>'pull')::uuid,(v->>'partner')::uuid)
  where v?'pull'
 ), unique_rows as (
  select *,count(*) over(partition by n) as hits from options
 )
 select jsonb_agg(case when u.label is null then null
  when w.id is not null then jsonb_build_object('label',u.label,'key',w.id,'saved',true)
  else jsonb_build_object('label',u.label,'key',wishlist.token(_me,_scope,'add',u.detail)) end order by r.n)
 from requested r left join unique_rows u on u.n=r.n and u.hits=1
 left join wishlist.active w on w.actor=_me and (w.series=u.target or w.special=u.print)
$$;

create or replace function wishlist.picker(_me uuid,_scope uuid,q jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare results jsonb; term text:=lower(btrim(coalesce(q->>'text',''))); anchor jsonb; last_row jsonb;
begin
 if q->>'action'='source' then
   select jsonb_build_object('label',label,'key',wishlist.token(_me,_scope,'add',
     q||jsonb_build_object('print',print,'label',label))) into results
     from wishlist.encounter(_me,(q->>'offer')::uuid,(q->>'pull')::uuid,(q->>'partner')::uuid);
   return results;
 end if;
 if q ? 'cursor' then
   select detail into anchor from wishlist.handles where actor=_me and scope=_scope and purpose='search'
    and id=(q->>'cursor')::uuid and expires>now() and detail->'query'=q-'cursor';
   if not found then return null; end if;
 end if;
 with permitted as materialized (
  select *,count(*) over(partition by lower(label),kind) as collisions from wishlist.labels
 ), candidates as (
  select l.*,case when l.kind='secret' then 0 else 1 end priority from permitted l
  where collisions=1 and (l.kind='set')=(q->>'mode'='set')
    and position(term in lower(l.label))>0
    and (not q?'roster' or (l.kind='roster' and l.target=(q->>'roster')::uuid))
    and (not q?'collection' or exists(select from wishlist.cleared c where c.id=l.target
       and c.effect='set' and c.collection=q->>'collection'
       and exists(select from public.secret_card_pulls p join wishlist.specials() s on s.id=p.secret_card_id
         where p.participant_id=_me and s.collection=c.collection)))
    and not exists(select from wishlist.inventory i where i.owner=_me and i.kind=l.kind and i.print=l.print)
    and not exists(select from wishlist.wishes w where w.actor=_me and
      (l.kind='roster' and w.roster=l.print or l.kind='secret' and w.special=l.print or w.series=l.target))
 ), page as (
  select * from candidates where anchor is null or (priority,label,target)>
   ((anchor->>'priority')::int,anchor->>'label',(anchor->>'target')::uuid)
  order by priority,label,target limit 13
 )
 select jsonb_agg(to_jsonb(p) order by priority,label,target) into results from page p;
 if jsonb_array_length(results)>12 then
  last_row:=to_jsonb(wishlist.token(_me,_scope,'search',(results->11)||jsonb_build_object('query',q-'cursor')));
 end if;
 return jsonb_build_object('choices',coalesce((select jsonb_agg(jsonb_build_object('label',v->>'label',
  'key',wishlist.token(_me,_scope,'add',v))) from jsonb_array_elements(results) with ordinality a(v,n)
  where n<=12),'[]'::jsonb),'cursor',last_row);
end $$;

create or replace function wishlist.add_wish(_me uuid,_scope uuid,q jsonb) returns boolean
language plpgsql set search_path=pg_catalog as $$
declare h jsonb;
begin
 delete from wishlist.wishes w where actor=_me and not exists(select from wishlist.active a where a.id=w.id);
 if (select count(*) from wishlist.wishes where actor=_me)>=8 then return false; end if;
 if q->>'action'='surprise' then
  insert into wishlist.wishes(actor,broad) values(_me,true) on conflict do nothing;
  return found;
 end if;
 delete from wishlist.handles where id=(q->>'key')::uuid and actor=_me and scope=_scope
 and purpose='add' and expires>now() returning detail into h;
 if not found then return false; end if;
 if h->>'action'='source' then
  insert into wishlist.wishes(actor,special,encounter) select _me,print,label
  from wishlist.encounter(_me,(h->>'offer')::uuid,(h->>'pull')::uuid,(h->>'partner')::uuid)
  where print=(h->>'print')::uuid and label=h->>'label' on conflict do nothing;
 else
  insert into wishlist.wishes(actor,roster,special,series,clearance)
   select _me,case when kind='roster' then print end,case when kind='secret' then print end,
   case when kind='set' then target end,case when kind='secret' then target end
   from wishlist.labels l where l.kind=h->>'kind' and l.target=(h->>'target')::uuid and label=h->>'label'
   and (select count(*) from wishlist.labels other where lower(other.label)=lower(l.label) and other.kind=l.kind)=1
   and not exists(select from wishlist.inventory i where i.owner=_me and i.print=l.print and i.kind=l.kind)
   on conflict do nothing;
 end if;
 return found;
end $$;


-- The late grant has no slot on the stand. It can never ride an old acknowledgement.
create table if not exists wishlist.reveals(
 actor uuid references public.participants on delete cascade, day date, revision bytea not null,
 primary key(actor,day)
);
create or replace view wishlist.today as
 select p.participant_id actor,p.opened_on as day,p.cards,p.card_count,p.event_id,p.created_at,
 sha256(convert_to(jsonb_build_array(p.cards,p.late_pull_ids,p.event_id,extract(epoch from p.created_at))::text,'UTF8')) revision,
 cardinality(p.late_pull_ids)>0 late
 from public.pack_opens p where p.opened_on=(now() at time zone 'America/New_York')::date and p.participant_id is not null;
create or replace view wishlist.waiting as
 select t.actor from wishlist.today t where not exists(select from wishlist.reveals r
 where r.actor=t.actor and r.day=t.day and r.revision=t.revision)
 union select p.participant_id from public.pack_opens o join public.secret_card_pulls p
  on p.id=any(o.late_pull_ids) and p.participant_id=o.participant_id
  where p.created_at>=((now() at time zone 'America/New_York')::date::timestamp at time zone 'America/New_York');

create table if not exists wishlist.hidden(
 id uuid primary key default gen_random_uuid(),actor uuid references public.participants on delete cascade,
 partner uuid references public.participants on delete cascade, wishes uuid[], expires timestamptz not null
);
create index if not exists hidden_actor on wishlist.hidden(actor,partner);
create or replace view wishlist.stakes as
 select i.offer_id,o.status,o.resolved_at,i.kind,coalesce(i.card_copy_id,i.secret_pull_id) copy,
 case i.giver_side when 'proposer' then o.proposer_id else o.recipient_id end holder,
 case i.giver_side when 'proposer' then o.recipient_id else o.proposer_id end seeker
 from public.trade_offer_items i join public.trade_offers o on o.id=i.offer_id;
create or replace view wishlist.free as
 select i.* from wishlist.inventory i where i.rank between 1 and 5
 and not exists(select from public.market_listings l where status='active' and l.kind=i.kind
 and coalesce(l.card_copy_id,l.secret_pull_id)=i.copy)
 and not exists(select from wishlist.stakes s where s.status='pending' and s.kind=i.kind and s.copy=i.copy);
create index if not exists wish_market_copy on public.market_listings(kind,coalesce(card_copy_id,secret_pull_id)) where status='active';
create index if not exists wish_pending_copy on public.trade_offer_items(kind,coalesce(card_copy_id,secret_pull_id));

create or replace view wishlist.enrolled as
 select * from wishlist.members m where live and matching and consent is not null
 and not exists(select from wishlist.waiting where actor=m.id);


-- A cascading item delete must not shorten a cooldown. Pending offers are
-- checked live; reopening one removes the snapshot.
create table if not exists wishlist.cooldowns(
 offer uuid references public.trade_offers on delete cascade,
 holder uuid, seeker uuid, kind text, print uuid, until_at timestamptz,
 primary key(offer,holder,kind,print)
);
create index if not exists wish_quiet_pair on wishlist.cooldowns(holder,seeker,until_at);
create or replace function wishlist.quiet() returns trigger language plpgsql security definer
set search_path=pg_catalog set timezone='America/New_York' as $$
begin
 delete from wishlist.cooldowns where offer=new.id;
 if new.status in ('declined','cancelled') and exists(select from wishlist.rollout where matching) then
  insert into wishlist.cooldowns
   select new.id,s.holder,s.seeker,i.kind,i.print,case when new.status='declined'
   then now()+interval '168 hours' else (current_date+1)::timestamptz end
   from wishlist.stakes s join wishlist.inventory i using(kind,copy) where s.offer_id=new.id on conflict do nothing;
 end if;
 return null;
end $$;
create or replace trigger wish_quiet after update of status on public.trade_offers
 for each row when (old.status is distinct from new.status) execute function wishlist.quiet();

-- Start from free copies, not the unowned catalogue. Limit each join to the
-- viewer's own supply or their own eight predicates. Keep typed print keys.
create or replace function wishlist.edges(viewer uuid)
returns table(holder uuid,seeker uuid,kind text,print uuid,copy uuid,grade text,keep text,
 held bigint,label text,interest int,wish uuid,created timestamptz,reason text)
language sql stable set search_path=pg_catalog set jit=off as $$
 with people as materialized(select id from wishlist.enrolled),
 watch as materialized(select w.* from wishlist.active w join people p on p.id=w.actor),
 supply as materialized(
  select i.owner,i.kind,i.print,(array_agg(copy order by rank desc,copy))[1] copy,
    (array_agg(grade order by rank desc,copy))[1] grade,
    (array_agg(grade order by rank,copy desc))[1] keep
  from wishlist.free i join people p on p.id=i.owner
  group by i.owner,i.kind,i.print having count(*)>=2
 ),
 legal as materialized(
  select s.*,coalesce(r.label,c.name) title from supply s
  left join wishlist.roster r on s.kind='roster' and r.id=s.print
  left join wishlist.specials() c on s.kind='secret' and c.id=s.print
  where c.id is not null or r.id is not null
 ),
 quiet as materialized(
  select s.holder,s.seeker,s.kind,i.print from wishlist.stakes s join wishlist.inventory i using(kind,copy)
  where viewer in (s.holder,s.seeker) and s.status='pending'
  union all select holder,seeker,kind,print from wishlist.cooldowns
   where viewer in(holder,seeker) and until_at>now()
 )
 select s.owner,w.actor,s.kind,s.print,s.copy,s.grade,s.keep,
 (select count(*) from wishlist.inventory i where (i.owner,i.kind,i.print)=(s.owner,s.kind,s.print)),
 case when w.clearance is not null then w.label else s.title end,
 case when w.broad then 3 when w.series is not null then 2 else 1 end,w.id,w.created,w.label
 from legal s join watch w on w.actor<>s.owner and viewer in (w.actor,s.owner) and (
  (s.kind='roster' and w.roster=s.print) or
  (s.kind='secret' and (w.broad or w.special=s.print or exists(select from wishlist.cleared c
     where c.effect='set' and c.id=w.series and c.print=s.print))))
 where not exists(select from wishlist.inventory i where (i.owner,i.kind,i.print)=(w.actor,s.kind,s.print))
 and not exists(select from quiet q where (q.holder,q.seeker,q.kind,q.print)=(s.owner,w.actor,s.kind,s.print))
 and not exists(select from wishlist.hidden h where h.actor=viewer and h.partner in (s.owner,w.actor)
 and h.expires>now() and w.id=any(h.wishes))
$$;

-- Internal pair snapshots are never returned to a phone. An exact label
-- approved for one collector cannot disclose a private association to another.
create or replace function wishlist.pairs(viewer uuid,focus jsonb default null)
returns table(partner uuid,deal jsonb,priority int,ours timestamptz,theirs timestamptz)
language sql stable set search_path=pg_catalog set jit=off as $$
 with ranked as (
 select e.*,case when holder=viewer then seeker else holder end peer,
 row_number() over(partition by holder,seeker order by interest,created,kind,print,wish) n
 from wishlist.edges(viewer) e where focus is null or
 case when focus?'wish' then seeker<>viewer or wish=(focus->>'wish')::uuid
 else holder<>viewer or (kind=focus->>'kind' and print=(focus->>'print')::uuid) end
 ), best as materialized(select * from ranked where n=1)
 select p.id,jsonb_build_object('partner',p.id,'name',p.name,'consent',p.consent,
 'give',to_jsonb(g),'want',to_jsonb(w),'focus',focus),
 case when g.copy is not null and w.copy is not null then 0 else 10 end
 +coalesce(w.interest,g.interest),w.created,g.created
 from wishlist.enrolled p left join best g on g.peer=p.id and g.holder=viewer
 left join best w on w.peer=p.id and w.seeker=viewer
 where case when focus?'wish' then w.copy is not null
 else g.copy is not null or (focus is null and w.copy is not null) end
$$;
create or replace function wishlist.brief(edge jsonb,mine boolean) returns jsonb language sql stable set search_path=pg_catalog as $$
 select case when edge->>'copy' is not null then jsonb_build_object('kind',edge->'kind','copy',edge->'copy',
 'grade',edge->'grade','label',edge->'label')||case when mine then jsonb_build_object('held',edge->'held','keep',edge->'keep')
 else '{}'::jsonb end end
$$;

-- An episode is a zero-to-some transition for one saved predicate. A second
-- supplier (or a second print in a rolling watch) cannot start another.
create table if not exists wishlist.availability(
 wish uuid primary key references wishlist.wishes on delete cascade,
 actor uuid references public.participants on delete cascade, consent uuid not null,
 absent timestamptz, episode uuid, started timestamptz, seen timestamptz
);
create index if not exists notice_actor on wishlist.availability(actor,consent);
create table if not exists wishlist.installations(
 installation uuid primary key, actor uuid references public.participants on delete cascade,
 consent uuid not null, session_id uuid not null, project text not null,
 enrolled timestamptz not null default now(), expires timestamptz not null
);
create table if not exists wishlist.outbox(
 id uuid primary key default gen_random_uuid(), actor uuid not null references public.participants on delete cascade,
 consent uuid not null, installation uuid not null references wishlist.installations on delete cascade,
 session_id uuid not null,project text not null, episode uuid not null, league_day date not null, expires timestamptz not null,
 lease uuid, until_at timestamptz, attempts int not null default 0,
 status text not null default 'ready' check(status in ('ready','claimed','unknown','sent','cancelled')),
 unique(actor,installation,league_day),unique(installation,episode)
);
create index if not exists wish_dispatch on wishlist.outbox(status,until_at);
create or replace function wishlist.withdraw() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 delete from wishlist.availability where actor=old.actor;
 delete from wishlist.installations where actor=old.actor;
 delete from wishlist.handles where actor=old.actor;
 return null;
end $$;
create or replace trigger wish_withdraw after update of consent,generation on wishlist.accounts for each row
 when((old.consent,old.generation) is distinct from (new.consent,new.generation)) execute function wishlist.withdraw();

-- Approval and consent never carry to another pilot, even on a remove/re-add.
create or replace function wishlist.rotate() returns trigger language plpgsql security definer
set search_path=pg_catalog as $$
begin
 if new.pilot is distinct from old.pilot then new.audience:=gen_random_uuid(); end if;
 if new.audience<>old.audience then
   update wishlist.accounts set consent=null,generation=gen_random_uuid(),changed=now();
 end if;
 return new;
end $$;
create or replace trigger wish_rotate before update of pilot,audience on wishlist.rollout
 for each row execute function wishlist.rotate();

create or replace function wishlist.reconcile(who uuid) returns boolean language plpgsql
set search_path=pg_catalog set timezone='America/New_York' set jit=off as $$
declare gen uuid; uncertain boolean;
begin
 perform 1 from wishlist.accounts where actor=who for update;
 select consent into gen from wishlist.enrolled where id=who and notices;
 if not found then return false; end if;
 select exists(select from wishlist.waiting w join wishlist.members m on m.id=w.actor
  where m.live and m.consent is not null) into uncertain;
 with hits as materialized(select distinct wish from wishlist.edges(who) where seeker=who)
 insert into wishlist.availability as a(wish,actor,consent,absent,started)
 select w.id,who,gen,case when h.wish is null then now() end,case when h.wish is not null then now() end from wishlist.active w
 left join hits h on h.wish=w.id where w.actor=who and (not uncertain or h.wish is not null)
 on conflict(wish) do update set
  consent=gen,
  absent=case when excluded.absent is not null then coalesce(a.absent,now()) end,
  episode=case when excluded.absent is null and gen=a.consent then
    case when a.absent<=now()-interval '30 minutes' or a.absent is not null and a.started is null
      then gen_random_uuid() when a.absent is null then a.episode end end,
  started=case when excluded.absent is null and a.absent is not null and gen=a.consent
    and (a.started is null or a.absent<=now()-interval '30 minutes') then now() else a.started end,
  seen=case when a.absent is null then a.seen end;
 update wishlist.accounts set checked=clock_timestamp() where actor=who;
 return exists(select from wishlist.availability a join wishlist.edges(who) e on e.wish=a.wish
  where a.actor=who and a.consent=gen and a.episode is not null and a.seen is null and a.started>now()-interval '24 hours');
end $$;
create or replace function wishlist.notice_for(who uuid,context_id uuid,edge jsonb) returns uuid
language sql volatile set search_path=pg_catalog as $$
 select wishlist.token(who,context_id,'seen',jsonb_agg(a.episode)) from wishlist.availability a
 join wishlist.enrolled m on m.id=a.actor and m.consent=a.consent and m.notices
 join wishlist.edges(who) e on e.wish=a.wish where a.actor=who and a.episode is not null and a.seen is null
 and a.started>now()-interval '24 hours' and e.holder=(edge->>'holder')::uuid and e.kind=edge->>'kind'
 and e.print=(edge->>'print')::uuid having count(*)>0
$$;

-- Owner-only scheduler entry. SKIP LOCKED lets another worker make progress.
create or replace function wishlist.sweep(batch int default 25) returns int language plpgsql
set search_path=pg_catalog set timezone='America/New_York' set jit=off as $$
declare a record; n int:=0;
begin
 for a in select x.actor from wishlist.accounts x join wishlist.enrolled m on m.id=x.actor and m.notices
 order by x.checked nulls first,x.actor limit greatest(1,least(batch,100)) for update of x skip locked loop
  n:=n+1;
  if wishlist.reconcile(a.actor) and (select delivery from wishlist.rollout)
   and localtime>=time '09:00' and localtime<time '21:00' then
   insert into wishlist.outbox(actor,consent,installation,session_id,project,episode,league_day,expires)
    select distinct on(i.installation) a.actor,i.consent,i.installation,i.session_id,i.project,v.episode,current_date,v.started+interval '24 hours'
    from wishlist.availability v join wishlist.installations i using(actor,consent)
    join wishlist.edges(a.actor) e on e.wish=v.wish
    where v.actor=a.actor and v.episode is not null and v.seen is null and i.expires>now() and i.enrolled<v.started
    and v.started<=now()-interval '15 minutes' and v.started>now()-interval '24 hours'
    and not exists(select from wishlist.outbox past where past.actor=a.actor and past.installation=i.installation and past.league_day=v.started::date and past.league_day<current_date)
    order by i.installation,v.started on conflict do nothing;
  end if;
 end loop;
 return n;
end $$;
create or replace function wishlist.claim() returns setof wishlist.outbox language sql volatile
set search_path=pg_catalog set timezone='America/New_York' as $$
 update wishlist.outbox b set lease=gen_random_uuid(),until_at=now()+interval '2 minutes',status='claimed',attempts=attempts+1
 where b.id in (select o.id from wishlist.outbox o join wishlist.enrolled m on m.id=o.actor and m.consent=o.consent and m.notices
 join wishlist.installations i on i.installation=o.installation and i.actor=o.actor and i.consent=o.consent
 join wishlist.availability v on v.actor=o.actor and v.episode=o.episode and v.seen is null
 where (select delivery from wishlist.rollout) and localtime>=time '09:00' and localtime<time '21:00'
 and (i.project,i.session_id)=(o.project,o.session_id) and i.expires>now() and o.expires>now() and o.league_day=current_date and o.attempts<3
 and (o.status='ready' or o.status='claimed' and o.until_at<now())
 and exists(select from wishlist.edges(o.actor) e where e.wish=v.wish)
 order by o.expires limit 10 for update of o skip locked) returning b.*
$$;


-- Private scheduler contract only. Re-check the lease after provider proof.
-- Commit 'unknown' before handing off, so a crash cannot repeat a send.
create or replace function wishlist.consume(_id uuid,_lease uuid) returns boolean
language plpgsql set search_path=pg_catalog set timezone='America/New_York' as $$
declare checked_at timestamptz;
begin
 perform 1 from wishlist.rollout where delivery and notices and core and matching for share;
 if not found then return false; end if;
 perform 1 from wishlist.outbox where id=_id and lease=_lease and status='claimed' for update;
 if not found then return false; end if;
 checked_at:=clock_timestamp();
 if checked_at::time<time '09:00' or checked_at::time>=time '21:00' then return false; end if;
 update wishlist.outbox o set status='unknown'
 from wishlist.installations i join wishlist.enrolled m on m.id=i.actor and m.consent=i.consent
 join wishlist.availability a on a.actor=m.id and a.consent=m.consent
 where o.id=_id and o.lease=_lease and o.status='claimed' and o.league_day=checked_at::date and o.until_at>checked_at
 and (i.project,i.session_id)=(o.project,o.session_id) and i.enrolled<a.started and o.expires>checked_at and (i.installation,i.actor,i.consent)=(o.installation,o.actor,o.consent) and i.expires>checked_at
 and a.episode=o.episode and a.seen is null and exists(select from wishlist.edges(o.actor) where wish=a.wish);
 return found;
end $$;

create or replace function wishlist.cleanup() returns void language plpgsql set search_path=pg_catalog as $$
begin
 delete from wishlist.handles where id in(select id from wishlist.handles where expires<now() limit 1000);
 delete from wishlist.hidden where id in(select id from wishlist.hidden where expires<now() limit 1000);
 delete from wishlist.reveals where day<(now() at time zone 'America/New_York')::date;
 delete from wishlist.cooldowns where until_at<=now();
 delete from wishlist.limits where began<now()-interval '1 hour';
 delete from wishlist.installations where expires<now();
 delete from wishlist.outbox where expires<now();
 delete from wishlist.sent where created<now()-interval '7 days';
 delete from wishlist.protected p using public.trade_offers o where p.offer=o.id and o.status<>'pending'
  and o.resolved_at<now()-interval '7 days';
 delete from wishlist.approval where (published is null and created<now()-interval '1 hour') or withdrawn<now()-interval '1 day';
 delete from wishlist.wishes w where id in (select id from wishlist.wishes except select id from wishlist.active limit 500);
 update wishlist.availability set episode=null,seen=null where episode is not null and started<now()-interval '24 hours';
end $$;

create or replace function wishlist.page(_me uuid,_scope uuid,q jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare anchor jsonb; focus jsonb; rows_json jsonb; cursor_id uuid; entry record; leads jsonb:='[]'; d jsonb;
begin
 if q?'wish' then
  if q?'focus' or not exists(select from wishlist.active where id=(q->>'wish')::uuid and actor=_me) then return null; end if;
  focus:=jsonb_build_object('wish',q->'wish');
 elsif q?'focus' then
  select detail into focus from wishlist.handles where actor=_me and scope=_scope and id=(q->>'focus')::uuid
  and purpose='focus' and expires>now();
  if not found then return null; end if;
 end if;
 if q?'cursor' then
  select detail into anchor from wishlist.handles where actor=_me and scope=_scope and id=(q->>'cursor')::uuid
  and purpose='page' and expires>now() and detail->'focus' is not distinct from q->'focus' and detail->'wish' is not distinct from q->'wish';
  if not found then return null; end if;
 end if;
 for entry in select partner,deal,priority,coalesce(ours,'infinity') a,coalesce(theirs,'infinity') b
  from wishlist.pairs(_me,focus) where anchor is null or
  (priority,coalesce(ours,'infinity'),coalesce(theirs,'infinity'),partner)>
  ((anchor->>'priority')::int,(anchor->>'a')::timestamptz,(anchor->>'b')::timestamptz,(anchor->>'partner')::uuid)
  order by priority,a,b,partner limit 4
 loop
 if jsonb_array_length(leads)=3 then cursor_id:=wishlist.token(_me,_scope,'page',rows_json); exit; end if;
 rows_json:=(to_jsonb(entry)-'deal')||(q-'cursor'-'action'-'scope');
 d:=entry.deal;
 leads:=leads||jsonb_build_object('key',wishlist.token(_me,_scope,'deal',d),'name',d->>'name',
 'give',d#>>'{give,label}','exact',coalesce(d#>>'{give,interest}'='1',false),
 'get',case d#>>'{want,interest}' when '1' then d#>>'{want,label}' when '2' then d#>>'{want,reason}'
 when '3' then 'a special card you’re missing' end,'notice',wishlist.notice_for(_me,_scope,d->'want'));
 end loop;
 return jsonb_build_object('leads',leads,'cursor',cursor_id);
end $$;

create table if not exists wishlist.protected(
 offer uuid references public.trade_offers on delete cascade, kind text, copy uuid, print uuid not null,
 giver uuid not null, receiver uuid not null, grade text not null, keeper text not null, primary key(offer,kind,copy)
);
create table if not exists wishlist.sent(
 actor uuid references public.participants on delete cascade, key uuid, terms jsonb not null,
 offer uuid references public.trade_offers on delete cascade, created timestamptz default now(),primary key(actor,key)
);

-- Called by both canonical settlement and Undo under their sorted participant
-- and item locks. This obligation survives consent withdrawal and rollout pauses.
create or replace function wishlist.safe(_offer uuid) returns boolean
language sql stable set search_path=pg_catalog set jit=off as $$
 select not exists(select from wishlist.protected p where p.offer=_offer and (
 not exists(select from wishlist.stakes s join wishlist.inventory i using(kind,copy)
 where s.offer_id=p.offer and (s.kind,s.copy,s.holder,s.seeker)=(p.kind,p.copy,p.giver,p.receiver)
 and i.owner=p.giver and i.print=p.print and i.grade=p.grade)
 or exists(select from public.market_listings l where l.status='active' and l.kind=p.kind
 and coalesce(l.card_copy_id,l.secret_pull_id)=p.copy)
 or exists(select from wishlist.stakes s where s.offer_id<>p.offer and s.status='pending' and s.kind=p.kind and s.copy=p.copy)
 or not exists(select from wishlist.free f where (f.owner,f.kind,f.print)=(p.giver,p.kind,p.print)
 and f.rank<=case p.kind when 'roster' then public.card_edition_rank(p.keeper) else public.secret_tier_rank(p.keeper) end
 and not exists(select from wishlist.stakes s where s.offer_id=p.offer and s.copy=f.copy and s.kind=f.kind))
 or exists(select from wishlist.inventory i where (i.owner,i.kind,i.print)=(p.receiver,p.kind,p.print))
 or (p.kind='secret' and not exists(select from wishlist.specials() where id=p.print))
 or (p.kind='roster' and not exists(select from wishlist.roster where id=p.print))
 ))
$$;
create or replace function public.trade_has_both_sides(_offer_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select exists(select from public.trade_offer_items where offer_id=_offer_id and giver_side='proposer')
 and exists(select from public.trade_offer_items where offer_id=_offer_id and giver_side='recipient')
 and case when exists(select from wishlist.protected where offer=_offer_id)
 then wishlist.safe(_offer_id) else true end
$$;

-- Only report last-copy flags for the exact Trade rows on these two trays.
-- In particular, no grouping key for same-named concealed prints leaves SQL.
create or replace function wishlist.review_flags(_me uuid,_peer uuid,d jsonb,q jsonb)
returns jsonb language sql stable set search_path=pg_catalog as $$
 with requested as (
  select _me holder,'give' side,v from jsonb_array_elements(q->'give') v
  union all select _peer,'want',v from jsonb_array_elements(q->'want') v
 ), selected as materialized (
  select distinct i.owner,i.kind,i.print,i.copy,r.side
  -- Manual rows must not signal somebody else's unrelated pending commitments.
  -- The caller separately validates the suggested stake through wishlist.pairs.
  from requested r join wishlist.inventory i on i.owner=r.holder and i.kind=r.v->>'kind'
    and i.copy=coalesce(r.v->>'cardCopyId',r.v->>'secretPullId')::uuid and i.rank between 1 and 5
  where (i.kind='secret' and exists(select from wishlist.specials() where id=i.print))
     or (i.kind='roster' and exists(select from wishlist.roster where id=i.print)
       and exists(select from public.card_copies c where c.participant_id=i.owner and c.event_participant_id=i.print and c.id<>i.copy))
 ), last_copies as (
  select s.copy from selected s where s.kind='secret'
  and not exists(select from public.secret_card_pulls held where held.participant_id=s.owner
    and held.secret_card_id=s.print and not exists(select from selected x where x.kind='secret' and x.copy=held.id))
  and not exists(select from selected x where x.owner<>s.owner and x.kind='secret' and x.print=s.print)
 )
 select jsonb_build_object('last',coalesce((select jsonb_agg(copy order by copy) from last_copies),'[]'))
 where (select count(*) from selected)=(select count(*) from requested)
 and exists(select from selected s where s.kind=d->s.side->>'kind' and s.copy=(d->s.side->>'copy')::uuid)
$$;

create or replace function wishlist.deal(_me uuid,_scope uuid,q jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare d jsonb; peer uuid; k uuid:=(q->>'key')::uuid; result jsonb; oid uuid; op text:=q->>'action'; prior wishlist.sent;
begin
 if op='undo' then
   delete from wishlist.hidden where id=k and actor=_me;
   return jsonb_build_object('ok',found);
 end if;
 if op='send' then
  select * into prior from wishlist.sent where actor=_me and key=k;
  if found then
    if prior.terms=q then return jsonb_build_object('offerId',prior.offer,'retry',true); end if;
    return null;
  end if;
 end if;
 select detail into d from wishlist.handles where id=k and actor=_me and scope=_scope and purpose='deal' and expires>clock_timestamp();
 if not found then return null; end if;
 peer:=(d->>'partner')::uuid;
 if op='send' and peer is distinct from (q->>'recipientId')::uuid then return null; end if;
 if op='send' then
  perform 1 from wishlist.accounts where actor=peer for update;
  if exists(select from wishlist.stakes s join wishlist.inventory i using(kind,copy)
    where s.status='pending' and exists(select from jsonb_array_elements(jsonb_build_array(d->'give',d->'want')) v
    where (s.holder,s.seeker,i.kind,i.print)=((v->>'holder')::uuid,(v->>'seeker')::uuid,v->>'kind',(v->>'print')::uuid)))
    then return jsonb_build_object('open',true); end if;
 end if;
 if not exists(select from wishlist.pairs(_me,nullif(d->'focus','null')) where partner=peer and deal=d) then return null; end if;
 if op='hide' then
  insert into wishlist.hidden(actor,partner,wishes,expires)
   values(_me,peer,array(select distinct wish from wishlist.edges(_me)
    where peer in(holder,seeker)),now()+interval '7 days')
   returning id into k;
  return jsonb_build_object('key',k);
 elsif op='review' then
  return wishlist.review_flags(_me,peer,d,q);
 elsif op='prepare' then
  return jsonb_build_object('recipientId',peer,'name',d->'name','give',wishlist.brief(d->'give',true),
    'want',wishlist.brief(d->'want',false));
 end if;
 if op<>'send' then return null; end if;
 result:=public.create_trade_offer(_me,peer,(select id from wishlist.season),q->'give',q->'want');
 oid:=(result->>'offerId')::uuid;
 -- Check both edited trays against the same copy/grade keys Review showed.
 -- Copy IDs and grades in this comparison can veto, never confer permission.
 if jsonb_array_length(q->'reviewed')<>(select count(*) from public.trade_offer_items where offer_id=oid)
 or q->'reviewed' is distinct from (select jsonb_agg(reviewed.k order by reviewed.k) from (
  select i.giver_side||':'||i.kind||':'||v.copy||':'||v.grade||
  case when i.kind='secret' and not exists(
    select from wishlist.inventory owned where owned.owner=v.owner and owned.kind=v.kind and owned.print=v.print
    and not exists(select from wishlist.stakes s where s.offer_id=oid and s.kind=v.kind and s.copy=owned.copy)
  ) and not exists(select from wishlist.stakes incoming join wishlist.inventory other using(kind,copy)
    where incoming.offer_id=oid and incoming.seeker=v.owner and incoming.kind=v.kind and other.print=v.print)
  then ':last' else '' end k
  from public.trade_offer_items i join wishlist.inventory v
   on i.kind=v.kind and coalesce(i.card_copy_id,i.secret_pull_id)=v.copy
  where i.offer_id=oid and v.rank between 1 and 5) reviewed)
 then raise exception 'Trade changed'; end if;
 insert into wishlist.protected
 select oid,s.kind,s.copy,i.print,s.holder,s.seeker,i.grade,v->>'keep'
 from wishlist.stakes s join wishlist.inventory i using(kind,copy)
 join jsonb_array_elements(jsonb_build_array(d->'give',d->'want')) v
 on (s.kind,s.copy,s.holder)=(v->>'kind',(v->>'copy')::uuid,(v->>'holder')::uuid)
 where s.offer_id=oid;
 if not found or not wishlist.safe(oid) then raise exception 'Trade changed'; end if;
 insert into wishlist.sent(actor,key,terms,offer) values(_me,k,q,oid);
 return jsonb_build_object('offerId',oid,'retry',false);
end $$;

create or replace function wishlist.receipt(_me uuid,_scope uuid,q jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare t wishlist.today; k uuid:=(q->>'key')::uuid; best record; rev jsonb;
begin
 select * into t from wishlist.today where actor=_me and day=(q->>'day')::date and not late
 and event_id=(select id from wishlist.season) and card_count>0 and card_count=jsonb_array_length(cards);
 if not found or exists(select from jsonb_array_elements(t.cards) s where s?'adopted' or
 (case s->>'kind' when 'roster' then jsonb_typeof(s->'heldBefore')='number' and public.card_edition_rank(s->>'edition')<=5
  when 'secret' then jsonb_typeof(s->'duplicate')='boolean' and s?'tierBefore' and s?'pullId'
  and public.secret_tier_rank(s->>'tier')<=5 end) is not true) then return null; end if;
 rev:=to_jsonb(encode(t.revision,'hex'));
 if k is null then return jsonb_build_object('key',wishlist.token(_me,_scope,'receipt',rev)); end if;
 if not exists(select from wishlist.handles where id=k and actor=_me and purpose='receipt' and scope=_scope
 and detail=rev and expires>now()) then return null; end if;
 insert into wishlist.reveals values(_me,t.day,t.revision) on conflict(actor,day) do update set revision=excluded.revision;
 if not exists(select from wishlist.enrolled where id=_me) then return jsonb_build_object('key',k); end if;
 with slots as (
 select n-1 slot,s->>'kind' kind,(s->>'id')::uuid print from jsonb_array_elements(t.cards) with ordinality a(s,n)
 where case s->>'kind' when 'roster' then (s->>'heldBefore')::int>0
 and exists(select from public.card_mints where participant_id=_me and event_participant_id=(s->>'id')::uuid and minted_on=t.day)
 and exists(select from public.card_copies where participant_id=_me and event_participant_id=(s->>'id')::uuid
  and source='pull' and acquired_on=t.day and edition=s->>'edition')
 when 'secret' then s->'duplicate'='true' and exists(select from public.secret_card_pulls p where p.id=(s->>'pullId')::uuid
  and p.participant_id=_me and p.secret_card_id=(s->>'id')::uuid and p.tier=s->>'tier'
  and p.pulled_on=t.day and not p.granted and p.event_id=t.event_id and p.created_at=t.created_at)
 end
 ), edges as materialized(select * from wishlist.edges(_me))
 select s.kind,s.print,min(slot) slot,count(distinct e.seeker) demand,
 bool_or(exists(select from edges b where b.holder=e.seeker and b.seeker=_me)) mutual
 into best from slots s join edges e using(kind,print) where e.holder=_me
 group by s.kind,s.print order by mutual desc,demand desc,min(slot) limit 1;
 if not found then return jsonb_build_object('key',k); end if;
 return jsonb_build_object('key',k,'slot',best.slot,'count',best.demand,
 'focus',wishlist.token(_me,_scope,'focus',jsonb_build_object('kind',best.kind,'print',best.print)));
end $$;

create or replace function public.wishlist_request(_me uuid,_issued timestamptz,_account uuid,_request jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='America/New_York' set jit=off as $$
declare op text:=_request->>'action'; m wishlist.members; scope_id uuid; items jsonb; extra jsonb:='{}';
 old_key uuid; replacement uuid; sent_id uuid; original wishlist.handles;
begin
 if _issued is null or _me is null or op is null then return null; end if;
 if op='read' and not exists(select from wishlist.rollout where core and _me=any(pilot))
 and not exists(select from wishlist.accounts where actor=_me) then return null; end if;
 perform 1 from wishlist.rollout for share;
 -- Lock before cap and ownership checks. A matched send locks the pair in UUID order.
 if op='send' then
  perform 1 from public.participants where id in (_me,(_request->>'recipientId')::uuid) order by id for update;
 else
  perform 1 from public.participants where id=_me for update;
 end if;
 select * into m from wishlist.members where id=_me;
 if not found or (not m.live and not exists(select from wishlist.accounts where actor=_me)) then return null; end if;
 insert into wishlist.accounts(actor) values(_me) on conflict do nothing;
 perform 1 from wishlist.accounts where actor=_me for update;
 select * into m from wishlist.members where id=_me;
 if not found or _issued<=clock_timestamp()-interval '2160 hours' or _issued<m.cutover or _issued>clock_timestamp()+interval '1 minute'
 or exists(select from public.member_codes where participant_id=_me and date_trunc('milliseconds',created_at)>_issued)
 or (_account is not null and not exists(select from public.account_identities where user_id=_account and participant_id=_me))
 or (_account is null and m.verify_account) then return null; end if;
 scope_id:=wishlist.context(m,_issued);
 if op<>'read' and (_request->>'scope')::uuid is distinct from scope_id then return null; end if;
 if op='outcome' then
   -- This takes the same participant lock as Send and can never create a trade.
   -- Retire an uncommitted key so a delayed Send cannot overtake this answer.
   old_key:=(_request->>'key')::uuid;
   select offer into sent_id from wishlist.sent where actor=_me and key=old_key and terms->>'scope'=scope_id::text;
   if found then return jsonb_build_object('offerId',sent_id); end if;
   delete from wishlist.handles where actor=_me and scope=scope_id and purpose='deal' and id=old_key
     returning * into original;
   -- Reissue only the same deal, never extend its lifetime. Keep the old key as
   -- a status-only pointer in case this response is also lost. Prepare and Send
   -- still check the entire deal (including both consent generations) live.
   if found and original.expires>clock_timestamp() and m.live and m.matching and m.consent is not null
     and wishlist.allowed(_me,'retry',30) then
     insert into wishlist.handles(actor,scope,purpose,detail,expires)
       values(_me,scope_id,'deal',original.detail,original.expires) returning id into replacement;
     insert into wishlist.handles(id,actor,scope,purpose,detail,expires)
       values(old_key,_me,scope_id,'retired',jsonb_build_object('replacement',replacement),original.expires);
   end if;
   select h.detail into items from wishlist.handles h join wishlist.handles fresh
     on fresh.id=(h.detail->>'replacement')::uuid and fresh.purpose='deal' and fresh.actor=_me and fresh.scope=scope_id
     where h.id=old_key and h.actor=_me and h.scope=scope_id and h.purpose='retired' and h.expires>clock_timestamp()
       and m.live and m.matching and m.consent is not null;
   -- Once a receipt has aged out, absence is no longer proof of failure.
   return jsonb_build_object('offerId',null)||coalesce(items,jsonb_build_object('unknown',true));
 elsif op='remove' then
   delete from wishlist.wishes where actor=_me and id=(_request->>'key')::uuid and version=(_request->>'version')::uuid;
   if not found then return null; end if;
 elsif op='private' then
   update wishlist.accounts set consent=null,generation=gen_random_uuid(),changed=now() where actor=_me;
 -- While paused, an existing owner can still clear the reveal barrier
 -- and remove individual wishes. The receipt discloses no interest.
 elsif op='receipt' and not m.live and exists(select from wishlist.waiting where actor=_me)
   and wishlist.allowed(_me,'paused_receipt',120) then return wishlist.receipt(_me,scope_id,_request);
 elsif op<>'read' and not m.live then return null;
 elsif not wishlist.allowed(_me,'reads',900) then return null;
 elsif op='receipt' then return wishlist.receipt(_me,scope_id,_request);
 elsif op<>'read' and exists(select from wishlist.waiting where actor=_me) then return null;
 elsif op='seen' and m.matching and m.notices and m.consent is not null then
  update wishlist.availability a set seen=now() from wishlist.handles h
  where h.actor=_me and h.scope=scope_id and h.purpose='seen' and h.expires>now() and h.id=(_request->>'key')::uuid
  and a.actor=_me and a.consent=m.consent and a.seen is null and h.detail ? a.episode::text
  and exists(select from wishlist.edges(_me) e where e.wish=a.wish);
  return jsonb_build_object('ok',found);
 elsif op='matches' and m.matching and m.consent is not null then
  perform wishlist.reconcile(_me);
  return wishlist.page(_me,scope_id,_request);
 elsif op in ('prepare','review','send','hide','undo') and m.matching and m.consent is not null then
   if op in ('prepare','review') and not wishlist.allowed(_me,'prepare',60) then return null; end if;
   return wishlist.deal(_me,scope_id,_request);
 elsif op='shortcuts' then return wishlist.shortcuts(_me,scope_id,_request);
 elsif op in ('search','source') then return wishlist.picker(_me,scope_id,_request);
 elsif op in ('add','surprise') then
   if not wishlist.allowed(_me,'adds',24) or not wishlist.add_wish(_me,scope_id,_request) then return null; end if;
 elsif op='join' and m.matching and m.consent is null then
   update wishlist.accounts set consent=gen_random_uuid(),event_id=m.event_id,audience=m.audience,changed=now() where actor=_me;
 elsif op<>'read' then return null;
 end if;
 select * into m from wishlist.members where id=_me;
 scope_id:=wishlist.context(m,_issued);
 if exists(select from wishlist.waiting where actor=_me) then
  return jsonb_build_object('scope',scope_id,'live',m.live,'available',false,'joined',m.consent is not null,'items','[]'::jsonb,'pending',true);
 end if;
 if m.live and m.matching and m.consent is not null then
  extra:=jsonb_build_object('fresh',wishlist.reconcile(_me));
  select extra||jsonb_build_object('detail',case
   when deal#>>'{give,copy}' is not null and deal#>>'{want,copy}' is not null then 'You and '||(deal->>'name')||' can trade.'
   when deal#>>'{want,copy}' is not null then 'A card is available.'
   else 'Your spare fits a wishlist.' end)
   into extra from wishlist.pairs(_me) order by priority,ours,theirs,partner limit 1;
  extra:=coalesce(extra,'{}');
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('key',id,'version',version,'label',label,'roster',roster,
 'kind',case when broad then 'broad' when series is not null then 'set' else 'exact' end) order by created),'[]')
 into items from wishlist.active where actor=_me;
 if op='read' and not m.live and items='[]'::jsonb and m.consent is null then return null; end if;
 return jsonb_build_object('scope',scope_id,'live',m.live,'available',m.live and m.matching,
 'joined',m.consent is not null,'items',items)||extra;
end $$;
revoke all on function public.wishlist_request(uuid,timestamptz,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.wishlist_request(uuid,timestamptz,uuid,jsonb) to service_role;

-- Private objects have no client grants even in installations with permissive defaults.
do $$ declare t text; begin
 for t in select tablename from pg_tables where schemaname='wishlist' loop
  execute format('alter table wishlist.%I enable row level security',t);
 end loop;
end $$;
revoke all on all tables in schema wishlist from public,anon,authenticated,service_role;
revoke all on all functions in schema wishlist from public,anon,authenticated,service_role;
