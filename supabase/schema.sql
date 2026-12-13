-- AskBox (匿名提问箱). Lives in the shared "commonplace" Supabase project; every object is prefixed ab_.
-- Nothing is readable directly: the anon key only calls the ab_* functions below.
-- Owner actions need the box key, kept in the owner's browser (stored here only as a hash).
-- Askers are never identified: their random device id is hashed together with the box handle,
-- so the owner can block a sender without ever learning who it is, and hashes differ per box.

create table if not exists public.ab_boxes (
  handle text primary key check (handle ~ '^[a-z0-9_]{3,20}$'),
  name text not null check (char_length(name) between 1 and 40),
  prompt text not null default '',
  color text not null default '#d9452b',
  key_hash text not null,
  paused boolean not null default false,
  words text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.ab_questions (
  id uuid primary key default gen_random_uuid(),
  handle text not null references public.ab_boxes (handle) on delete cascade on update cascade,
  body text not null,
  asker text not null,
  status text not null default 'new' check (status in ('new', 'read', 'answered', 'archived', 'filtered')),
  answer text,
  answered_at timestamptz,
  public boolean not null default false,
  pinned boolean not null default false,
  likes int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists ab_questions_box on public.ab_questions (handle, created_at desc);
create index if not exists ab_questions_asker on public.ab_questions (handle, asker, created_at desc);

create table if not exists public.ab_blocks (
  handle text not null references public.ab_boxes (handle) on delete cascade on update cascade,
  asker text not null,
  created_at timestamptz not null default now(),
  primary key (handle, asker)
);

create table if not exists public.ab_likes (
  question_id uuid not null references public.ab_questions (id) on delete cascade,
  liker text not null,
  primary key (question_id, liker)
);

alter table public.ab_boxes enable row level security;
alter table public.ab_questions enable row level security;
alter table public.ab_blocks enable row level security;
alter table public.ab_likes enable row level security;
revoke all on public.ab_boxes, public.ab_questions, public.ab_blocks, public.ab_likes from anon, authenticated;

create or replace function public.ab_hash(p text) returns text
language sql immutable as $$ select encode(sha256(convert_to(coalesce(p, ''), 'UTF8')), 'hex') $$;

create or replace function public.ab_check(p_handle text, p_key text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from ab_boxes where handle = lower(p_handle) and key_hash = ab_hash(p_key)) then
    raise exception 'AB_KEY';
  end if;
end $$;

-- Public view of a question (never includes the asker hash).
create or replace function public.ab_pub(q ab_questions) returns jsonb
language sql stable as $$
  select jsonb_build_object('id', q.id, 'body', q.body, 'answer', q.answer, 'at', q.created_at,
    'answered_at', q.answered_at, 'pinned', q.pinned, 'likes', q.likes)
$$;

create or replace function public.ab_create(p_handle text, p_name text, p_prompt text, p_color text, p_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare h text := lower(trim(p_handle));
begin
  if h !~ '^[a-z0-9_]{3,20}$' then raise exception 'AB_HANDLE'; end if;
  if char_length(trim(coalesce(p_name, ''))) < 1 then raise exception 'AB_NAME'; end if;
  if char_length(coalesce(p_key, '')) < 24 then raise exception 'AB_KEY'; end if;
  if exists (select 1 from ab_boxes where handle = h) then raise exception 'AB_TAKEN'; end if;
  insert into ab_boxes (handle, name, prompt, color, key_hash)
  values (h, left(trim(p_name), 40), left(coalesce(p_prompt, ''), 120),
          case when p_color ~ '^#[0-9a-fA-F]{6}$' then p_color else '#d9452b' end, ab_hash(p_key));
  return jsonb_build_object('handle', h);
end $$;

create or replace function public.ab_taken(p_handle text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from ab_boxes where handle = lower(trim(p_handle)))
$$;

create or replace function public.ab_box(p_handle text, p_device text default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'handle', b.handle, 'name', b.name, 'prompt', b.prompt, 'color', b.color, 'paused', b.paused,
    'liked', coalesce((select jsonb_agg(l.question_id) from ab_likes l join ab_questions q on q.id = l.question_id
                       where q.handle = b.handle and l.liker = ab_hash(coalesce(p_device, '') || ':like')), '[]'),
    'items', coalesce((select jsonb_agg(ab_pub(q) order by q.pinned desc, q.answered_at desc)
                       from (select * from ab_questions q where q.handle = b.handle and q.status = 'answered' and q.public
                             order by q.pinned desc, q.answered_at desc limit 200) q), '[]'))
  from ab_boxes b where b.handle = lower(trim(p_handle))
$$;

create or replace function public.ab_ask(p_handle text, p_body text, p_device text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  b ab_boxes;
  h text := lower(trim(p_handle));
  body text := trim(coalesce(p_body, ''));
  who text;
  st text := 'new';
  w text;
begin
  select * into b from ab_boxes where handle = h;
  if not found then raise exception 'AB_NOBOX'; end if;
  if b.paused then raise exception 'AB_PAUSED'; end if;
  if char_length(body) < 1 or char_length(body) > 500 then raise exception 'AB_LENGTH'; end if;
  if char_length(coalesce(p_device, '')) < 16 then raise exception 'AB_DEVICE'; end if;
  who := ab_hash(p_device || ':' || h);
  if (select count(*) from ab_questions where handle = h and asker = who and created_at > now() - interval '1 minute') >= 3
     or (select count(*) from ab_questions where handle = h and asker = who and created_at > now() - interval '1 day') >= 40
     or (select count(*) from ab_questions where handle = h and created_at > now() - interval '1 day') >= 1000 then
    raise exception 'AB_SLOW';
  end if;
  -- Blocked senders and filtered words are accepted quietly, so the sender can't tell.
  if exists (select 1 from ab_blocks where handle = h and asker = who) then
    return jsonb_build_object('ok', true);
  end if;
  foreach w in array b.words loop
    if w <> '' and position(lower(w) in lower(body)) > 0 then st := 'filtered'; exit; end if;
  end loop;
  insert into ab_questions (handle, body, asker, status) values (h, body, who, st);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.ab_question(p_handle text, p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select ab_pub(q) || jsonb_build_object('name', b.name, 'color', b.color, 'handle', b.handle)
  from ab_questions q join ab_boxes b on b.handle = q.handle
  where q.handle = lower(trim(p_handle)) and q.id = p_id and q.status = 'answered' and q.public
$$;

create or replace function public.ab_like(p_id uuid, p_device text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare who text := ab_hash(coalesce(p_device, '') || ':like'); n int; on_ boolean;
begin
  if char_length(coalesce(p_device, '')) < 16 then raise exception 'AB_DEVICE'; end if;
  if not exists (select 1 from ab_questions where id = p_id and status = 'answered' and public) then raise exception 'AB_NOQ'; end if;
  delete from ab_likes where question_id = p_id and liker = who;
  if found then on_ := false; else insert into ab_likes values (p_id, who); on_ := true; end if;
  update ab_questions set likes = (select count(*) from ab_likes where question_id = p_id) where id = p_id returning likes into n;
  return jsonb_build_object('likes', n, 'on', on_);
end $$;

-- Owner functions --------------------------------------------------------------------------------

create or replace function public.ab_inbox(p_handle text, p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h text := lower(trim(p_handle));
begin
  perform ab_check(h, p_key);
  return (select jsonb_build_object(
    'box', jsonb_build_object('handle', b.handle, 'name', b.name, 'prompt', b.prompt, 'color', b.color,
                              'paused', b.paused, 'words', to_jsonb(b.words), 'created', b.created_at,
                              'blocked', (select count(*) from ab_blocks k where k.handle = b.handle)),
    'items', coalesce((select jsonb_agg(ab_pub(q) || jsonb_build_object('status', q.status, 'public', q.public)
                                        order by q.created_at desc)
                       from ab_questions q where q.handle = b.handle), '[]'))
    from ab_boxes b where b.handle = h);
end $$;

create or replace function public.ab_answer(p_handle text, p_key text, p_id uuid, p_answer text, p_public boolean)
returns void language plpgsql security definer set search_path = public as $$
declare a text := trim(coalesce(p_answer, ''));
begin
  perform ab_check(p_handle, p_key);
  if char_length(a) > 2000 then raise exception 'AB_LENGTH'; end if;
  update ab_questions set
    answer = nullif(a, ''),
    status = case when a = '' then 'read' else 'answered' end,
    answered_at = case when a = '' then null else coalesce(answered_at, now()) end,
    public = case when a = '' then false else p_public end
  where id = p_id and handle = lower(trim(p_handle));
end $$;

-- Change status / pinned / public on one or more questions. p_set: {"status": "...", "pinned": bool, "public": bool}
create or replace function public.ab_set(p_handle text, p_key text, p_ids uuid[], p_set jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform ab_check(p_handle, p_key);
  if p_set ? 'status' and p_set->>'status' not in ('new', 'read', 'archived') then raise exception 'AB_STATUS'; end if;
  update ab_questions set
    -- an answered question taken out of the archive goes back to answered
    status = case when not p_set ? 'status' then status
                  when p_set->>'status' <> 'archived' and answer is not null then 'answered'
                  else p_set->>'status' end,
    pinned = coalesce((p_set->>'pinned')::boolean, pinned),
    public = case when p_set ? 'public' then (p_set->>'public')::boolean and answer is not null else public end
  where handle = lower(trim(p_handle)) and id = any(p_ids);
end $$;

create or replace function public.ab_delete(p_handle text, p_key text, p_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  perform ab_check(p_handle, p_key);
  delete from ab_questions where handle = lower(trim(p_handle)) and id = any(p_ids);
end $$;

-- Block whoever sent this question: future questions from that device are dropped, and their
-- unanswered ones are removed.
create or replace function public.ab_block(p_handle text, p_key text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare h text := lower(trim(p_handle)); who text;
begin
  perform ab_check(h, p_key);
  select asker into who from ab_questions where id = p_id and handle = h;
  if who is null then return; end if;
  insert into ab_blocks (handle, asker) values (h, who) on conflict do nothing;
  delete from ab_questions where handle = h and asker = who and status <> 'answered';
end $$;

create or replace function public.ab_unblock_all(p_handle text, p_key text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform ab_check(p_handle, p_key);
  delete from ab_blocks where handle = lower(trim(p_handle));
end $$;

-- p_set: {"name","prompt","color","paused","words": [..]}
create or replace function public.ab_settings(p_handle text, p_key text, p_set jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform ab_check(p_handle, p_key);
  update ab_boxes set
    name = coalesce(nullif(left(trim(p_set->>'name'), 40), ''), name),
    prompt = coalesce(left(p_set->>'prompt', 120), prompt),
    color = case when p_set->>'color' ~ '^#[0-9a-fA-F]{6}$' then p_set->>'color' else color end,
    paused = coalesce((p_set->>'paused')::boolean, paused),
    words = case when p_set ? 'words'
                 then (select coalesce(array_agg(distinct left(lower(trim(x)), 40)), '{}') from jsonb_array_elements_text(p_set->'words') x where trim(x) <> '')
                 else words end
  where handle = lower(trim(p_handle));
end $$;

create or replace function public.ab_rename(p_handle text, p_key text, p_new text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n text := lower(trim(p_new));
begin
  perform ab_check(p_handle, p_key);
  if n !~ '^[a-z0-9_]{3,20}$' then raise exception 'AB_HANDLE'; end if;
  if exists (select 1 from ab_boxes where handle = n) then raise exception 'AB_TAKEN'; end if;
  update ab_boxes set handle = n where handle = lower(trim(p_handle));
  return jsonb_build_object('handle', n);
end $$;

create or replace function public.ab_rekey(p_handle text, p_key text, p_new text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform ab_check(p_handle, p_key);
  if char_length(coalesce(p_new, '')) < 24 then raise exception 'AB_KEY'; end if;
  update ab_boxes set key_hash = ab_hash(p_new) where handle = lower(trim(p_handle));
end $$;

create or replace function public.ab_drop(p_handle text, p_key text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform ab_check(p_handle, p_key);
  delete from ab_boxes where handle = lower(trim(p_handle));
end $$;

revoke all on function public.ab_check(text, text) from public, anon, authenticated;
grant execute on function
  public.ab_create(text, text, text, text, text), public.ab_taken(text), public.ab_box(text, text),
  public.ab_ask(text, text, text), public.ab_question(text, uuid), public.ab_like(uuid, text),
  public.ab_inbox(text, text), public.ab_answer(text, text, uuid, text, boolean),
  public.ab_set(text, text, uuid[], jsonb), public.ab_delete(text, text, uuid[]),
  public.ab_block(text, text, uuid), public.ab_unblock_all(text, text),
  public.ab_settings(text, text, jsonb), public.ab_rename(text, text, text),
  public.ab_rekey(text, text, text), public.ab_drop(text, text)
to anon, authenticated;
