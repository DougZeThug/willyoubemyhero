-- A revision belongs to the settings, not the audience. Stopping twice must
-- invalidate a confirmation left open on another device even when already off.
alter table wishlist.rollout add column if not exists revision uuid not null default gen_random_uuid();

create or replace function wishlist.revise_rollout() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  new.revision := gen_random_uuid();
  return new;
end $$;
create or replace trigger management_revision before update on wishlist.rollout
for each row execute function wishlist.revise_rollout();
--> statement-breakpoint
-- Supabase safeupdate also applies inside triggers. Rotate every existing
-- account generation, including former members, on any change of audience.
create or replace function wishlist.rotate() returns trigger language plpgsql security definer
set search_path=pg_catalog as $$
begin
 if new.pilot is distinct from old.pilot then new.audience:=gen_random_uuid(); end if;
 if new.audience<>old.audience then
   update wishlist.accounts set consent=null,generation=gen_random_uuid(),changed=now()
   where generation is not null;
 end if;
 return new;
end $$;
--> statement-breakpoint
-- A screen that was left open is not evidence the database is still safe.
-- Keep emergency shutdown independent of this check.
create or replace function wishlist.management_ready() returns boolean
language sql stable set search_path=pg_catalog as $$
  select coalesce(
    to_regprocedure('wishlist.sweep(integer)') is not null
    and to_regprocedure('wishlist.safe(uuid)') is not null
    and position('wishlist.safe' in pg_get_functiondef(to_regprocedure('public.trade_has_both_sides(uuid)')))>0
    and has_function_privilege('service_role', dispatcher, 'execute')
    and not exists(select from (values ('anon'),('authenticated')) roles(role_name)
      where has_schema_privilege(role_name,'wishlist','usage')
        or has_function_privilege(role_name,dispatcher,'execute'))
    and not exists(select from pg_tables where schemaname='wishlist' and not rowsecurity)
    and not exists(select from pg_publication_tables where schemaname='wishlist')
    and (select count(*) from pg_trigger t join pg_proc p on p.oid=t.tgfoid
      where p.pronamespace='wishlist'::regnamespace and t.tgenabled in ('O','A')
        and t.tgname in ('wish_special','wish_roster','wish_rotate','wish_withdraw','wish_quiet',
          'wish_account','wish_link','wish_code','wish_replace','wish_member','wish_season',
          'wish_start','wish_changed','wish_preview'))=14,
    false)
  from (select to_regprocedure('public.wishlist_request(uuid,timestamptz,uuid,jsonb)') as dispatcher) api
$$;
--> statement-breakpoint
-- Only released catalogue metadata, eligible names and the operator's own
-- configuration. Never inspect an individual's wants, holdings or consent.
create or replace function wishlist.management_state() returns jsonb
language sql stable set search_path=pg_catalog as $$
  select jsonb_build_object(
    'revision', r.revision, 'core', r.core, 'matching', r.matching,
    'notices', r.notices, 'delivery', r.delivery, 'pilot', r.pilot,
    'trade', coalesce((select trading from wishlist.season),false),
    'installed', wishlist.management_ready(),
    'members', coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name,id)
      from wishlist.members),'[]'),
    'prints', coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,
      'collection',p.collection,'setName',s.label) order by s.label,p.name,p.id)
      from wishlist.specials() p left join public.secret_collections s on s.id=p.collection),'[]'),
    'labels', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'label',a.label,'effect',a.effect,
      'prints',coalesce((select jsonb_agg(c.print order by c.print) from wishlist.cleared c where c.id=a.id),'[]'))
      order by a.effect,a.label)
      from wishlist.approval a where a.audience=r.audience and a.published is not null and a.withdrawn is null),'[]')
  ) from wishlist.rollout r
$$;
--> statement-breakpoint
-- Confirm exactly the rows shown in the private preview. Never re-expand
-- a selection by set name. A stale row aborts the whole batch.
create or replace function wishlist.publish_selection(q jsonb) returns void
language plpgsql set search_path=pg_catalog as $$
declare
  batch uuid[] := '{}';
  ids uuid[] := '{}';
  item jsonb;
  chosen uuid;
  effect text := q->>'effect';
begin
  if effect is null or effect not in ('search','set') or
     jsonb_typeof(q->'prints') is distinct from 'array' or
     jsonb_array_length(q->'prints') not between 1 and 500 then
    raise exception 'Invalid selection';
  end if;
  -- Keep catalogue updates from changing the reviewed rows until commit.
  perform 1 from public.secret_cards where id in
    (select (value->>'id')::uuid from jsonb_array_elements(q->'prints')) order by id for share;
  perform 1 from public.secret_collections where id in
    (select value->>'collection' from jsonb_array_elements(q->'prints')) order by id for share;
  for item in select value from jsonb_array_elements(q->'prints') loop
    chosen := (item->>'id')::uuid;
    if chosen=any(ids) or not exists (
      select from wishlist.specials() p left join public.secret_collections s on s.id=p.collection
      where p.id=chosen and p.name=item->>'name'
        and p.collection is not distinct from (item->>'collection')
        and s.label is not distinct from (item->>'setName')
    ) then raise exception 'Stale print'; end if;
    ids := array_append(ids,chosen);
    if effect='search' then
      batch := array_append(batch,wishlist.preview(array[chosen],effect,item->>'label'));
    end if;
  end loop;
  if effect='set' then
    batch := array[wishlist.preview(ids,effect,q->>'label')];
  end if;
  perform wishlist.publish(batch,'PUBLISH REVIEWED LABELS');
end $$;
--> statement-breakpoint
create or replace function public.manage_wishlist(_admin uuid,_event uuid,_request jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog set jit=off as $$
declare
  op text := _request->>'action';
  flag text := _request->>'feature';
  enabled boolean;
  current_settings wishlist.rollout;
  chosen uuid[];
  grant_id uuid;
begin
  if op='read' then
    select * into strict current_settings from wishlist.rollout for share;
  else
    select * into strict current_settings from wishlist.rollout for update;
  end if;
  -- Recheck after waiting. A just-revoked account cannot finish an edit.
  perform 1 from public.admin_accounts where user_id=_admin for share;
  if not found then return null; end if;
  perform 1 from public.events where id=_event and active for share;
  if not found or _event is distinct from (select id from wishlist.season) then return null; end if;
  if op='read' then return wishlist.management_state(); end if;
  if op='stop' then
    update wishlist.rollout set core=false, matching=false, notices=false, delivery=false where singleton;
    update wishlist.outbox set status='cancelled' where status in ('ready','claimed');
    return jsonb_build_object('ok',true);
  end if;
  if current_settings.revision is distinct from (_request->>'revision')::uuid then
    return jsonb_build_object('error','stale');
  end if;
  if op='switch' then
    if flag is null or flag not in ('core','matching','notices','delivery') or
      jsonb_typeof(_request->'enabled') is distinct from 'boolean' then return null; end if;
    enabled := (_request->>'enabled')::boolean;
    if enabled and (flag='delivery' or not wishlist.management_ready()
      or not exists(select from wishlist.season where trading)
      or not exists(select from wishlist.members where id=any(current_settings.pilot))
      or (flag='matching' and not current_settings.core)
      or (flag='notices' and not (current_settings.core and current_settings.matching))) then
      return jsonb_build_object('error','blocked');
    end if;
    update wishlist.rollout set
      core=case when flag='core' then enabled else core end,
      matching=case when flag='core' and not enabled then false when flag='matching' then enabled else matching end,
      notices=case when flag in ('core','matching') and not enabled then false when flag='notices' then enabled else notices end,
      delivery=false where singleton;
    update wishlist.outbox set status='cancelled' where status in ('ready','claimed');
    -- Re-enabling must baseline existing supply, not deliver a backlog.
    if flag='notices' or (not enabled and flag<>'delivery') then
      delete from wishlist.availability where actor=any(current_settings.pilot);
    end if;
    return jsonb_build_object('ok',true);
  elsif op='pilot' then
    if current_settings.core or current_settings.matching or current_settings.notices or current_settings.delivery
       or jsonb_typeof(_request->'members') is distinct from 'array'
       or jsonb_array_length(_request->'members')>500 then return jsonb_build_object('error','blocked'); end if;
    chosen := array(select distinct (value->>'id')::uuid from jsonb_array_elements(_request->'members') order by 1);
    if cardinality(chosen)<>jsonb_array_length(_request->'members') or exists (
      select from jsonb_array_elements(_request->'members') item where not exists(
        select from wishlist.members m where m.id=(item->>'id')::uuid and m.name=item->>'name')
    ) then return jsonb_build_object('error','stale'); end if;
    if chosen<>array(select unnest(current_settings.pilot) order by 1) then
      update wishlist.rollout set pilot=chosen where singleton;
    end if;
    return jsonb_build_object('ok',true);
  elsif op='publish' then
    if cardinality(current_settings.pilot)=0 then return jsonb_build_object('error','blocked'); end if;
    begin
      perform wishlist.publish_selection(_request);
    exception when unique_violation then return jsonb_build_object('error','duplicate');
      when raise_exception then return jsonb_build_object('error','stale');
    end;
  elsif op='revoke' then
    grant_id := (_request->>'id')::uuid;
    perform 1 from wishlist.approval where id=grant_id and audience=current_settings.audience
      and published is not null and withdrawn is null for update;
    if not found then return jsonb_build_object('error','stale'); end if;
    perform wishlist.revoke_batch(array[grant_id]);
  else
    return null;
  end if;
  update wishlist.rollout set revision=gen_random_uuid() where singleton;
  return jsonb_build_object('ok',true);
end $$;

revoke all on function wishlist.revise_rollout(),wishlist.management_ready(),wishlist.management_state(),wishlist.publish_selection(jsonb)
  from public,anon,authenticated,service_role;
revoke all on function public.manage_wishlist(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.manage_wishlist(uuid,uuid,jsonb) to service_role;
