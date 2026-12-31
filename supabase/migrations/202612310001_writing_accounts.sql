create table public.writing_workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  progress jsonb,
  progress_revision integer not null default 0,
  drafts jsonb,
  drafts_revision integer not null default 0
);

alter table public.writing_workspaces enable row level security;
revoke all on table public.writing_workspaces from public, anon, authenticated;
grant select on table public.writing_workspaces to authenticated;
create policy "Read own workspace" on public.writing_workspaces for select to authenticated
  using ((select auth.uid()) = user_id);

-- Both revisions are checked under the same row lock when importing both documents.
create function public.save_writing_workspace(
  expected_progress integer, new_progress jsonb, expected_drafts integer, new_drafts jsonb
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null then raise exception 'Sign in before saving.' using errcode = '42501'; end if;
  if new_progress is null and new_drafts is null then raise exception 'No document to save.'; end if;
  if new_progress is not null and (jsonb_typeof(new_progress) <> 'object' or octet_length(new_progress::text) > 8000000) then
    raise exception 'Invalid or oversized progress document.';
  end if;
  if new_drafts is not null and (jsonb_typeof(new_drafts) <> 'object' or octet_length(new_drafts::text) > 4000000) then
    raise exception 'Invalid or oversized drafts document.';
  end if;

  insert into public.writing_workspaces (user_id) values (owner_id) on conflict do nothing;
  update public.writing_workspaces
     set progress = coalesce(new_progress, progress),
         progress_revision = progress_revision + case when new_progress is null then 0 else 1 end,
         drafts = coalesce(new_drafts, drafts),
         drafts_revision = drafts_revision + case when new_drafts is null then 0 else 1 end
   where user_id = owner_id
     and (new_progress is null or progress_revision = expected_progress)
     and (new_drafts is null or drafts_revision = expected_drafts);
  return found;
end;
$$;

revoke all on function public.save_writing_workspace(integer, jsonb, integer, jsonb) from public, anon, authenticated;
grant execute on function public.save_writing_workspace(integer, jsonb, integer, jsonb) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('writing-prompt-images', 'writing-prompt-images', false, 2097152, array['image/png', 'image/jpeg', 'image/webp']);

create policy "Read own writing images" on storage.objects for select to authenticated
  using (bucket_id = 'writing-prompt-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Upload own writing images" on storage.objects for insert to authenticated
  with check (bucket_id = 'writing-prompt-images' and array_length(storage.foldername(name), 1) = 1
              and (storage.foldername(name))[1] = (select auth.uid())::text);
