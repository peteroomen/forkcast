# Forkcast roadmap

What's next, roughly in priority order. Notes come from using it for real.

## 1. Ingredient normalising and NZ names

Lists are only as good as the ingredient names behind them. Today there's a small
regex map (US → NZ names, a few common misspellings) applied on import and when the
list is built. That isn't enough: it misses things ("pepper" meaning capsicum,
"scallion" in odd forms), can't merge near-duplicates, and fixes nothing at the
source.

- **Canonical ingredient dictionary**: one row per real-world thing (NZ display
  name, aliases, supermarket section, typical shelf life, the unit it's bought in).
  Every meal ingredient links to an entry; the list groups by entry, not by text.
- **Fix at the source**: normalise on import, on paste and on save, not only when
  building the list. Clean up existing meals once (typos like "Corriander" or
  "Tumeric", sections like coriander filed under Pantry).
- **Context-aware swaps**: "pepper" is black pepper next to salt but capsicum in
  "1 red pepper, diced". Same for "cream", "stock", "chilli".
- **Smarter merging**: "chicken" / "chicken breast" / "bone-in chicken" stay
  separate, but "garlic" / "garlic cloves" / "minced garlic" merge.
- **Buyable quantities**: "1.13kg beef mince" → "2 × 500g packs + 1 × 150g"? At
  least round to what's on the shelf (tins, packs, bunches). Hide quantities that
  don't help ("3¾ tbsp soy sauce" → just "Soy sauce").
- **"Rename everywhere"** from the list or library, which updates aliases.

## 2. Speed

**Done (first pass):** measured from the US against production, warm page loads
went from ~1.15s to ~0.43s and cold ones from ~3.4s to ~1.4s.
- Middleware no longer calls Supabase Auth on every request (`getSession` from
  the cookie; RLS still verifies the token on every query).
- Pages read the user from the token, and household + members load in one query.
- Visited tabs stay in the client router cache for 30s, so switching back is
  instant (~60ms); saving anything clears it.
- A skeleton appears the moment you tap a tab.

**Done (second pass):** the server was already quick (each screen's queries
take ~5ms in the database; page TTFB from the US stays ~0.35s, which is nearly
all distance to Seoul). What was slow was the phone waiting on round trips:
- First tap on a tab, opening a meal and opening Pantry took ~0.8s; now ~50-100ms.
  Tabs are prefetched with their data (and re-prefetched after a save, on
  returning to the app and on each navigation), as are visible meal cards and
  the Pantry link. Prefetched copies are trusted for 2 minutes.
- Saves that refreshed twice (action revalidates, then `router.refresh()`) now
  render once: starting a plan and building the list went from ~1.3s to ~0.8s.
  Saving a new meal ~1.8s to ~1.3s (the action redirects to the meal).
- Shopping list: ticks from another phone are applied in place (no page
  refetch, ~0.5s sooner), this phone no longer refetches after its own ticks,
  and on connecting it re-reads the items, so a tick made before it was
  listening no longer goes missing. The realtime client loads after the list
  shows (/list JS 154kB to 117kB).
- The start page no longer loads supabase-js just to check for a session (/
  140kB to 103kB). Plan/list/pantry queries run in one parallel batch, the
  pantry page no longer builds the whole shopping page's data, the meal list
  sends only the columns it shows (93kB to 46kB), and multi-row saves run side by side.

**Next:**
- Cold starts: Fluid compute is the default for a project this new, but the
  API doesn't show it; confirm in Vercel > Settings > Functions. A cold
  function still costs ~1s on the first request after idle.
- Saves still wait one round trip (~0.5s from the US, similar from NZ) for the
  server's fresh page: e.g. adding a shopping item, starting a plan, saving a
  meal. Make these optimistic where a wrong guess is harmless.
- Edit forms are deliberately not prefetched (a stale prefetched form could
  overwrite someone else's change).
- An RPC per screen would save one more in-region round trip (~5-10ms): not
  worth it yet. No missing indexes matter at this size (tables are hundreds of
  rows).
- Real numbers from phones: Vercel Speed Insights.

## 3. Inline editing and tidier navigation

- **Edit ingredients where you are**: adding ingredients from the plan currently
  jumps to the meal editor and back is confusing. Open a sheet over the plan (or
  list) instead, save, and stay put.
- **Quick-edit sheet** for the common meal tweaks (how often, who cooks, effort,
  prep note) without the full form.
- **Back goes back**: return to wherever you came from (plan, list, library), not
  always the library.
- **Fewer nested pages**: pantry as a sheet off the list; settings sections
  collapsible.
- Swap a meal or add a forgotten item straight from the shopping list.

## 4. Ready-made meals and shops ✅ (done)

- **Ready-made** meal kind (oven or microwave: frozen pizza, the Costco lasagne).
  Saved with no ingredients, the meal itself goes on the list. Its product names
  are never guessed into ingredients, and they skip the "ingredients to check" review.
- **Shops**: Supermarket (Pak'nSave and Countdown as one), Costco, Butcher and
  Asian mart. Each dictionary item remembers its shop ("Buy at" in an item's menu),
  and the list gets shop tabs when it spans more than one.
- Still to do: the planner could favour ready-made meals on busy nights and suggest
  keeping one in the freezer as a fallback.

## 5. Voice and Google Keep

The family already uses Google Keep for shopping, and "Hey Google, add milk to the
shopping list" is the natural way to add things. Two routes, to research before
building (the Google side changes often, so check what's current):

- **Keep sync**: Google Assistant / Gemini put "add to my shopping list" items
  into Keep (when Keep is set as the shopping list provider), so syncing Forkcast
  with a Keep list gets voice for free. The catch: Google's official Keep API is
  only for Google Workspace accounts, not personal Gmail ones. Unofficial libraries
  exist but log in as you and break when Google changes things. Worth checking
  for anything newer.
- **Our own voice app**: Google shut down Conversational Actions (third-party
  "Talk to Forkcast" apps) in 2023, so a classic Google Home app may not be
  possible any more. Options to check: Gemini extensions or other ways to add
  your own actions, Android app shortcuts / App Actions if Forkcast became a
  native or TWA app, or a Home Assistant bridge if you run one.
- **Either way, Forkcast-side**: an "inbox" for items arriving from outside
  (Keep, voice, share sheet) that land on the Extras list, auto-sorted into
  sections, and voice-friendly commands like "we had tacos tonight" or "Megan's
  cooking Thursday".

Pick based on what's actually possible today: Keep sync if there's a reliable
path, otherwise the share sheet + PWA shortcut as a quick win.

## Also queued

- ✅ **Tonight card** (done): top of the Plan. Before cooking time: tonight's meal,
  who's cooking and prep. Cooking time: Start cooking (big-text cook mode, screen
  kept awake, steps one at a time) and We had this. After the evening ends:
  tomorrow and what to take out of the freezer. Switch times in Settings.
- ✅ **Planning nudges, claiming nights and invites** (done):
  - **Invites**: Settings, The household, the person icon next to anyone without a
    login makes a single-use link (two weeks). They sign in with Google or an email
    link and land on the Plan with the same access as everyone else. People who
    sign in are marked in the list.
  - **Claim a night** on the Plan for cooks other than the main one: pick a night,
    then a meal (your own first, search for the rest). It goes straight on the plan.
  - **Notifications**: "Want a night this fortnight?" once per plan to the other
    cooks with a login (waking hours only, skipped if they already have a night
    coming up), and "Megan's cooking Thursday: Butter chicken" to everyone else
    when someone claims. One "Claiming nights" switch in each person's reminders.
  - Still to do: the shopping list isn't rebuilt automatically after a claim (the
    heads-up says to rebuild it). The email-link sign-in has to be opened in the
    same browser the invite was opened in; Google is smoother.
- ✅ **Aisle order** (done): one order for the Supermarket (Pak'nSave and
  Countdown as one; other shops use it too). "Reorder aisles" on the Shopping list
  or Settings → Shopping: drag rows by the handle or use the arrows, Save, or Reset
  to default. The list, the "Got these already?" check and new builds follow it.
  Sections added later slot in at their default place. Still to do: a separate
  order per shop, if one ever matters.
- ✅ **Try something new** (done): one RecipeTin Eats idea per plan, on a weekend
  night (Sat, Sun, then Fri; else the least busy weeknight), only on the main
  cook's nights. Search terms come from the family's best-rated cuisines and
  proteins; recipes already in the library or dismissed are skipped. Let's try
  it imports the recipe (ingredients linked to the dictionary) onto that night;
  Another idea swaps; Not for us is remembered. Plan options → Try something new
  adds one to an existing plan. Searches use RecipeTin's WordPress API and are
  cached for a week. A first-time "make again: no" keeps it out of the planner's
  picks (the meal stays in the library).
  Left: no picture/idea preview before accepting beyond the title and photo; the
  site's search is loose, so ideas lean on title matching.
- **Stats**: most-loved meals, neglected favourites, who's cooked what.
- **Data tidy-ups**: Pad See Ew (Beef) uses RecipeTin's chicken version; "Kid 2" /
  "Kid 3" placeholders in Settings.
