-- Shops: where each thing is usually bought, and which shop each list item is for.
-- Pak'nSave and Countdown are one "supermarket": the same things, whichever is handy.
alter table forkcast.ingredients
  add column if not exists shop text not null default 'supermarket'
    check (shop in ('supermarket', 'costco', 'butcher', 'asian'));
alter table forkcast.shopping_items
  add column if not exists shop text not null default 'supermarket'
    check (shop in ('supermarket', 'costco', 'butcher', 'asian'));

-- Ready-made meals: heat and eat (frozen pizza, the Costco lasagne).
alter table forkcast.meals drop constraint if exists meals_kind_check;
alter table forkcast.meals add constraint meals_kind_check check (kind in ('head', 'recipe', 'ready'));

notify pgrst, 'reload schema';
