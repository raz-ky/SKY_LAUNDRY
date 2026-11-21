alter table public.services
  add column if not exists icon text not null default 'fa-shirt';

notify pgrst, 'reload schema';
