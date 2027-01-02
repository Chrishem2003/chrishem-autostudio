-- Expose only sanitized structure for explicitly published community gallery items.
-- The underlying automations table remains owner-only under RLS.
-- The publish columns only existed on the old hosted database, so this file
-- failed on a new project.
alter table public.automations
  add column if not exists is_published boolean not null default false,
  add column if not exists published_at timestamptz;

create or replace function public.list_public_gallery()
returns table (
  id uuid,
  name text,
  description text,
  vertical text,
  published_at timestamptz,
  nodes jsonb,
  edges jsonb
)
language sql
stable
security definer
set search_path = pg_catalog, public
set row_security = off
as $function$
  select
    a.id,
    a.name,
    a.description,
    a.vertical,
    a.published_at,
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', n.value -> 'id',
          'defId', n.value -> 'defId',
          'x', coalesce(n.value -> 'x', '0'::jsonb),
          'y', coalesce(n.value -> 'y', '0'::jsonb),
          'name', n.value -> 'name'
        ) order by n.ordinality
      )
      from jsonb_array_elements(
        case when jsonb_typeof(a.flow_json -> 'nodes') = 'array'
          then a.flow_json -> 'nodes' else '[]'::jsonb end
      ) with ordinality as n(value, ordinality)
      where n.value ? 'id' and n.value ? 'defId'
    ), '[]'::jsonb) as nodes,
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', e.value -> 'id',
          'from', e.value -> 'from',
          'to', e.value -> 'to'
        ) order by e.ordinality
      )
      from jsonb_array_elements(
        case when jsonb_typeof(a.flow_json -> 'edges') = 'array'
          then a.flow_json -> 'edges' else '[]'::jsonb end
      ) with ordinality as e(value, ordinality)
      where e.value ? 'id' and e.value ? 'from' and e.value ? 'to'
    ), '[]'::jsonb) as edges
  from public.automations as a
  where a.is_published is true
    and a.published_at is not null
  order by a.published_at desc
  limit 100;
$function$;

revoke all on function public.list_public_gallery() from public;
grant execute on function public.list_public_gallery() to anon, authenticated;
