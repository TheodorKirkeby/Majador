-- MajaDor 0006: the project list (things to do or build at home) with photos.
--
-- SHARED OBJECTS: three, all additive and all named after MajaDor.
--   1. A new private Storage bucket, `majador-projects`, for the photos.
--      Buckets are project-wide; no other app's bucket is touched.
--   2. Three policies on the project-wide table `storage.objects`. Each one
--      starts with `bucket_id = 'majador-projects'`, so they give access to
--      this bucket only and change nothing for files in any other bucket.
--      Their names start with "majador:" because policy names on that table
--      are shared by every app.
--   3. The last statement adds majador.projects and majador.project_images to
--      the project-wide `supabase_realtime` publication (as 0004 did for the
--      film list). Realtime still applies the tables' RLS.
-- Everything else lives in `majador`.
--
-- One transaction: if any statement fails, nothing is applied.

begin;

create table majador.projects (
  -- The phone creates the id, so a project added without signal can be queued
  -- and sent later without ever being inserted twice.
  id       uuid primary key default gen_random_uuid(),
  title    text not null check (char_length(btrim(title)) between 1 and 200),
  notes    text check (char_length(notes) <= 4000),
  -- Set when the project is finished; null = still to do.
  done_at  timestamptz,
  done_by  uuid references auth.users (id) on delete set null,
  added_by uuid default auth.uid() references auth.users (id) on delete set null,
  added_at timestamptz not null default now()
);

-- One row per photo. The file itself is in the Storage bucket at `path`
-- ("<project id>/<image id>.jpg"); the phone shrinks it before uploading.
create table majador.project_images (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references majador.projects (id) on delete cascade,
  path       text not null unique check (char_length(path) between 1 and 200),
  added_by   uuid default auth.uid() references auth.users (id) on delete set null,
  added_at   timestamptz not null default now()
);

create index project_images_project_id_idx on majador.project_images (project_id);

alter table majador.projects enable row level security;
alter table majador.project_images enable row level security;

-- One list for the whole household: any member can add, edit and delete.
create policy "members share the project list"
  on majador.projects for all
  to authenticated
  using (majador.is_member())
  with check (majador.is_member());

create policy "members share the project photos"
  on majador.project_images for all
  to authenticated
  using (majador.is_member())
  with check (majador.is_member());

-- Grants are not auto-applied on this project. Nothing for `anon`.
grant select, insert, update, delete on majador.projects, majador.project_images to authenticated;
grant select, insert, update, delete on majador.projects, majador.project_images to service_role;

-- SHARED: the bucket. Private (files are only reachable with a login or a
-- signed link), JPEG only, 5 MB per file.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('majador-projects', 'majador-projects', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

-- SHARED: access to the files in that bucket, for household members only.
-- No update policy: a photo is never overwritten, only added or removed.
create policy "majador: members see project photos"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'majador-projects' and majador.is_member());

create policy "majador: members add project photos"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'majador-projects' and majador.is_member());

create policy "majador: members remove project photos"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'majador-projects' and majador.is_member());

-- SHARED: publish these tables' changes over Realtime.
alter publication supabase_realtime add table majador.projects, majador.project_images;

commit;
