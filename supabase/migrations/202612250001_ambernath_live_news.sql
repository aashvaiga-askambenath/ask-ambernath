create extension if not exists pgcrypto;

create table if not exists public.news_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.news_articles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete restrict,
  headline text not null check (char_length(headline) between 5 and 180),
  description text not null check (char_length(description) between 20 and 10000),
  category_id uuid references public.news_categories(id) on delete restrict,
  category text not null,
  location text not null,
  incident_at timestamptz,
  source_reference text not null default '',
  accuracy_confirmed boolean not null default false,
  status text not null default 'PENDING_APPROVAL'
    check (status in ('DRAFT','PENDING_APPROVAL','APPROVED','PUBLISHED','REJECTED','NEEDS_MORE_INFORMATION','REMOVED','ARCHIVED')),
  is_breaking boolean not null default false,
  view_count integer not null default 0 check (view_count >= 0),
  admin_notes text not null default '',
  rejection_reason text not null default '',
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.news_media (
  id uuid primary key default gen_random_uuid(),
  news_id uuid references public.news_articles(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete restrict,
  media_type text not null check (media_type in ('PHOTO','VIDEO')),
  storage_bucket text not null default 'news-media',
  storage_path text not null,
  mime_type text not null,
  file_size bigint not null check (file_size > 0),
  processing_status text not null default 'UPLOADED'
    check (processing_status in ('TEMP','UPLOADED','PROCESSING','READY','FAILED')),
  uploaded_at timestamptz not null default now()
);

create table if not exists public.news_comments (
  id uuid primary key default gen_random_uuid(),
  news_id uuid not null references public.news_articles(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  parent_id uuid references public.news_comments(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  is_removed boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.news_likes (
  news_id uuid not null references public.news_articles(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (news_id, user_id)
);

create table if not exists public.news_reports (
  id uuid primary key default gen_random_uuid(),
  news_id uuid not null references public.news_articles(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (char_length(reason) between 3 and 1000),
  status text not null default 'OPEN' check (status in ('OPEN','INVESTIGATING','RESOLVED','DISMISSED')),
  created_at timestamptz not null default now(),
  unique (news_id, user_id)
);

create table if not exists public.news_bookmarks (
  news_id uuid not null references public.news_articles(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (news_id, user_id)
);

create table if not exists public.news_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  news_id uuid references public.news_articles(id) on delete cascade,
  type text not null,
  title text not null,
  message text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.news_moderation_logs (
  id uuid primary key default gen_random_uuid(),
  news_id uuid not null references public.news_articles(id) on delete cascade,
  admin_id uuid not null references public.profiles(id) on delete restrict,
  action text not null,
  old_status text,
  new_status text,
  reason text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists news_articles_public_feed_idx on public.news_articles (status, published_at desc);
create index if not exists news_articles_owner_created_idx on public.news_articles (user_id, created_at desc);
create index if not exists news_articles_category_idx on public.news_articles (category_id, status);
create index if not exists news_media_news_idx on public.news_media (news_id, media_type);
create index if not exists news_media_temp_owner_idx on public.news_media (user_id, news_id);
create index if not exists news_comments_news_created_idx on public.news_comments (news_id, created_at desc);
create index if not exists news_reports_status_created_idx on public.news_reports (status, created_at desc);

insert into public.news_categories (name, slug, sort_order) values
 ('Breaking News','breaking-news',1), ('Local News','local-news',2), ('Politics','politics',3),
 ('Traffic Updates','traffic-updates',4), ('Accidents and Emergencies','accidents-emergencies',5),
 ('Government Updates','government-updates',6), ('Education','education',7), ('Business','business',8),
 ('Events and Festivals','events-festivals',9), ('Weather','weather',10), ('Public Issues','public-issues',11),
 ('Other','other',12)
on conflict (slug) do update set name = excluded.name, sort_order = excluded.sort_order, is_active = true;

create or replace function public.enforce_news_pending_media()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  photo_count integer;
  video_count integer;
begin
  if new.status in ('PENDING_APPROVAL','APPROVED','PUBLISHED') then
    select count(*) filter (where media_type = 'PHOTO'),
           count(*) filter (where media_type = 'VIDEO')
      into photo_count, video_count
      from public.news_media
      where news_id = new.id and processing_status in ('UPLOADED','READY');
    if coalesce(photo_count,0) < 1 or coalesce(video_count,0) < 1 then
      raise exception using errcode='23514', message='Both a PHOTO and VIDEO are required';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists enforce_news_pending_media_insert on public.news_articles;
create trigger enforce_news_pending_media_insert
before insert or update of status on public.news_articles
for each row execute function public.enforce_news_pending_media();

create or replace function public.enforce_news_status_transition()
returns trigger language plpgsql security definer set search_path=public
as $$
begin
  if tg_op='UPDATE' and new.status is distinct from old.status then
    if old.status='PENDING_APPROVAL' and new.status not in ('APPROVED','REJECTED','NEEDS_MORE_INFORMATION','ARCHIVED') then
      raise exception using errcode='23514', message='Invalid news status transition';
    elsif old.status='APPROVED' and new.status not in ('PUBLISHED','REMOVED','ARCHIVED','NEEDS_MORE_INFORMATION') then
      raise exception using errcode='23514', message='Invalid news status transition';
    elsif old.status='PUBLISHED' and new.status not in ('REMOVED','ARCHIVED') then
      raise exception using errcode='23514', message='Invalid news status transition';
    elsif old.status='NEEDS_MORE_INFORMATION' and new.status not in ('PENDING_APPROVAL','REJECTED','ARCHIVED') then
      raise exception using errcode='23514', message='Invalid news status transition';
    elsif old.status in ('REJECTED','REMOVED','ARCHIVED') and new.status <> old.status then
      raise exception using errcode='23514', message='Terminal or archived news cannot transition';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_news_status_transition on public.news_articles;
create trigger enforce_news_status_transition
before update of status on public.news_articles
for each row execute function public.enforce_news_status_transition();

create or replace function public.protect_news_media()
returns trigger language plpgsql security definer set search_path=public
as $$
declare
  article_status text;
begin
  select status into article_status
  from public.news_articles
  where id=coalesce(new.news_id, old.news_id);
  if article_status in ('PUBLISHED','APPROVED') then
    raise exception using errcode='23514', message='Media cannot be changed after approval';
  end if;
  return coalesce(new,old);
end;
$$;

drop trigger if exists protect_news_media on public.news_media;
create trigger protect_news_media
before delete or update of news_id, storage_path, media_type, mime_type, file_size
on public.news_media for each row execute function public.protect_news_media();

create or replace function public.submit_news(
  p_user_id uuid, p_headline text, p_description text, p_category_id uuid, p_location text,
  p_incident_at timestamptz, p_source_reference text, p_media_ids uuid[], p_accuracy_confirmed boolean
)
returns public.news_articles language plpgsql security definer set search_path = public
as $$
declare
  article public.news_articles%rowtype;
  category_name text;
  photo_count integer;
  video_count integer;
  owned_media_count integer;
  stored_object_count integer;
begin
  if auth.uid() is null or auth.uid() <> p_user_id or p_accuracy_confirmed is distinct from true then
    raise exception using errcode='42501', message='Authentication and accuracy confirmation are required';
  end if;
  if char_length(trim(p_headline)) < 5 or char_length(trim(p_description)) < 20 then
    raise exception using errcode='22023', message='Headline and description are invalid';
  end if;
  select name into category_name from public.news_categories where id=p_category_id and is_active=true;
  if category_name is null then raise exception using errcode='22023', message='Invalid news category'; end if;
  select count(*) filter (where media_type='PHOTO'), count(*) filter (where media_type='VIDEO')
    into photo_count, video_count
    from public.news_media
    where id = any(p_media_ids) and user_id=p_user_id and news_id is null
      and processing_status='UPLOADED';
  if coalesce(photo_count,0)<1 or coalesce(video_count,0)<1 then
    raise exception using errcode='23514', message='Both a PHOTO and VIDEO are required';
  end if;
  select count(*) into owned_media_count
  from public.news_media
  where id=any(p_media_ids) and user_id=p_user_id and news_id is null
    and processing_status='UPLOADED';
  if owned_media_count <> coalesce(array_length(p_media_ids,1),0) then
    raise exception using errcode='42501', message='All media must belong to the authenticated user';
  end if;
  select count(*) into stored_object_count
  from public.news_media m
  join storage.objects o
    on o.bucket_id=m.storage_bucket and o.name=m.storage_path
  where m.id=any(p_media_ids) and m.user_id=p_user_id and m.news_id is null;
  if stored_object_count <> owned_media_count then
    raise exception using errcode='23514', message='One or more uploaded media objects are missing';
  end if;
  insert into public.news_articles (
    user_id, headline, description, category_id, category, location, incident_at,
    source_reference, accuracy_confirmed, status
  ) values (
    p_user_id, trim(p_headline), trim(p_description), p_category_id, category_name, trim(p_location),
    p_incident_at, coalesce(trim(p_source_reference),''), true, 'DRAFT'
  ) returning * into article;
  update public.news_media set news_id=article.id, processing_status='READY'
  where id=any(p_media_ids) and user_id=p_user_id and news_id is null;
  update public.news_articles set status='PENDING_APPROVAL' where id=article.id
  returning * into article;
  insert into public.news_notifications (user_id, news_id, type, title, message)
  values (p_user_id, article.id, 'News Submitted', 'News submitted', 'Your news is awaiting admin review.');
  return article;
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('news-media','news-media',false,52428800,array['image/jpeg','image/png','image/webp','video/mp4','video/webm'])
on conflict (id) do update set
  public=false,
  file_size_limit=52428800,
  allowed_mime_types=array['image/jpeg','image/png','image/webp','video/mp4','video/webm'];

alter table public.news_articles enable row level security;
alter table public.news_media enable row level security;
alter table public.news_comments enable row level security;
alter table public.news_likes enable row level security;
alter table public.news_reports enable row level security;
alter table public.news_bookmarks enable row level security;
alter table public.news_notifications enable row level security;
alter table public.news_moderation_logs enable row level security;
alter table public.news_categories enable row level security;

drop policy if exists "news_categories_public" on public.news_categories;
create policy "news_categories_public" on public.news_categories for select to anon, authenticated using(is_active);

drop policy if exists "news_public_published" on public.news_articles;
create policy "news_public_published" on public.news_articles for select to anon, authenticated
using(status='PUBLISHED');

drop policy if exists "news_owner_read" on public.news_articles;
create policy "news_owner_read" on public.news_articles for select to authenticated using(user_id=auth.uid());

drop policy if exists "news_admin_all" on public.news_articles;
create policy "news_admin_all" on public.news_articles for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());

drop policy if exists "news_media_owner_read" on public.news_media;
create policy "news_media_owner_read" on public.news_media for select to authenticated
using(user_id=auth.uid() or public.is_platform_admin());

drop policy if exists "news_media_owner_insert" on public.news_media;
create policy "news_media_owner_insert" on public.news_media for insert to authenticated
with check(user_id=auth.uid() and news_id is null);

drop policy if exists "news_media_owner_update" on public.news_media;
create policy "news_media_owner_update" on public.news_media for update to authenticated
using(user_id=auth.uid() and news_id is null)
with check(user_id=auth.uid() and news_id is null);

drop policy if exists "news_comments_public" on public.news_comments;
create policy "news_comments_public" on public.news_comments for select to anon, authenticated
using(not is_removed and exists(select 1 from public.news_articles n where n.id=news_id and n.status='PUBLISHED'));

drop policy if exists "news_comments_owner_insert" on public.news_comments;
create policy "news_comments_owner_insert" on public.news_comments for insert to authenticated
with check(
  user_id=auth.uid()
  and exists(select 1 from public.news_articles n where n.id=news_id and n.status='PUBLISHED')
);

drop policy if exists "news_comments_admin" on public.news_comments;
create policy "news_comments_admin" on public.news_comments for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());

drop policy if exists "news_likes_owner" on public.news_likes;
create policy "news_likes_owner" on public.news_likes for all to authenticated
using(user_id=auth.uid()) with check(user_id=auth.uid());

drop policy if exists "news_bookmarks_owner" on public.news_bookmarks;
create policy "news_bookmarks_owner" on public.news_bookmarks for all to authenticated
using(user_id=auth.uid()) with check(user_id=auth.uid());

drop policy if exists "news_reports_owner" on public.news_reports;
create policy "news_reports_owner" on public.news_reports for all to authenticated
using(user_id=auth.uid()) with check(user_id=auth.uid());

drop policy if exists "news_reports_admin" on public.news_reports;
create policy "news_reports_admin" on public.news_reports for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());

drop policy if exists "news_notifications_owner" on public.news_notifications;
create policy "news_notifications_owner" on public.news_notifications for all to authenticated
using(user_id=auth.uid()) with check(user_id=auth.uid());

drop policy if exists "news_moderation_admin" on public.news_moderation_logs;
create policy "news_moderation_admin" on public.news_moderation_logs for all to authenticated
using(public.is_platform_admin()) with check(public.is_platform_admin());

revoke all on public.news_articles, public.news_media, public.news_comments, public.news_likes,
  public.news_reports, public.news_bookmarks, public.news_notifications,
  public.news_moderation_logs, public.news_categories from anon, authenticated;

grant select on public.news_categories to anon, authenticated;
grant select on public.news_articles to anon, authenticated;
grant select on public.news_comments to anon, authenticated;
grant select, insert, update, delete on public.news_likes, public.news_bookmarks, public.news_reports to authenticated;
grant insert, select on public.news_comments to authenticated;
grant select, update(read_at) on public.news_notifications to authenticated;
grant select, insert, update on public.news_media to authenticated;
grant select, insert, update on public.news_articles to authenticated;
revoke all on function public.submit_news(uuid,text,text,uuid,text,timestamptz,text,uuid[],boolean) from public, anon;
grant execute on function public.submit_news(uuid,text,text,uuid,text,timestamptz,text,uuid[],boolean) to authenticated;
revoke all on function public.submit_news(uuid,text,text,uuid,text,timestamptz,text,uuid[],boolean) from public, anon, authenticated;

drop policy if exists "news_media_owner_upload" on storage.objects;
create policy "news_media_owner_upload" on storage.objects for insert to authenticated
with check (
  bucket_id='news-media'
  and split_part(name,'/',1)=auth.uid()::text
);

drop policy if exists "news_media_owner_or_admin_read" on storage.objects;
create policy "news_media_owner_or_admin_read" on storage.objects for select to authenticated
using (
  bucket_id='news-media'
  and (split_part(name,'/',1)=auth.uid()::text or public.is_platform_admin())
);
