-- Aisle order: the household's walk-the-store order of shopping sections
-- (section ids, e.g. {meat_seafood,produce,...}). Null = the default order.
-- Sections it doesn't mention keep their default place after the saved ones.
alter table forkcast.households
  add column if not exists aisle_order text[];

notify pgrst, 'reload schema';
