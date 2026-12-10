begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('farm-plans', 'farm-plans', false, 20971520, array['application/pdf'])
on conflict (id) do nothing;

create function public.farm_plan_object_farm_id(object_name text)
returns uuid
language sql immutable strict set search_path = ''
as $$
  select case when object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/plano\.pdf$'
    then split_part(object_name, '/', 1)::uuid end
$$;

create policy farm_plan_pdf_read on storage.objects for select to authenticated
  using (bucket_id = 'farm-plans' and public.farm_plan_object_farm_id(name) is not null
    and public.can_access_farm(public.farm_plan_object_farm_id(name)));

create policy farm_plan_pdf_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'farm-plans' and public.farm_plan_object_farm_id(name) is not null
    and public.can_manage_farm(public.farm_plan_object_farm_id(name)));

create policy farm_plan_pdf_replace on storage.objects for update to authenticated
  using (bucket_id = 'farm-plans' and public.farm_plan_object_farm_id(name) is not null
    and public.can_manage_farm(public.farm_plan_object_farm_id(name)))
  with check (bucket_id = 'farm-plans' and public.farm_plan_object_farm_id(name) is not null
    and public.can_manage_farm(public.farm_plan_object_farm_id(name)));

commit;
