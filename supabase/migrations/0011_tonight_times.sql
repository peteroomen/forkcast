-- The Tonight card on the Plan: when cooking starts (the card becomes the full
-- cooking card) and when the evening ends (it switches to tomorrow).
alter table forkcast.households
  add column if not exists cook_from    time not null default '16:00',
  add column if not exists evening_ends time not null default '21:00';

notify pgrst, 'reload schema';
