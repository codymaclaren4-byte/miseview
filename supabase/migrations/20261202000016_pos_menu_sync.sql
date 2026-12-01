-- POS menu sync + safer automatic syncing.
alter table public.pos_connections
  add column last_attempt_at     timestamptz,                         -- back off after a failed sync (no retry on every page view)
  add column auto_menu_prices    boolean not null default true,       -- keep MiseView menu prices equal to the POS
  add column menu_synced_at      timestamptz,
  add column menu_new_items      integer not null default 0 check (menu_new_items >= 0),     -- POS items not on the MiseView menu
  add column menu_prices_updated integer not null default 0 check (menu_prices_updated >= 0); -- at the last menu sync
