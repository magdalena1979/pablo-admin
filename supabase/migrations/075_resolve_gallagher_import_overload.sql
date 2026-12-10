begin;

-- La versión de 072 acepta cinco argumentos mediante sus parámetros opcionales.
-- Comprobar que está instalada antes de retirar la firma que genera ambigüedad.
do $$
begin
  if not exists (
    select 1
    from pg_proc
    where oid = to_regprocedure(
      'public.import_livestock_provider_csv(uuid,text,text,text,jsonb,text,text,text,text,text)'
    )
    and pronargdefaults = 5
  ) then
    raise exception 'Falta instalar el importador de la migración 072';
  end if;
end;
$$;

drop function if exists public.import_livestock_provider_csv(uuid, text, text, text, jsonb) restrict;

notify pgrst, 'reload schema';

commit;
