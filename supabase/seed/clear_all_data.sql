-- =====================================================================
-- DELETES ALL STOCK DATA: every item, shop, movement and backup record.
-- Use it to remove the test data before the app goes into real use.
-- The login (user account) is NOT deleted.
--
-- There is no undo. Export a backup first if anything in it matters.
-- Supabase -> SQL Editor -> New query -> paste -> Run.
-- =====================================================================
truncate table
  public.movement_lines,
  public.movements,
  public.items,
  public.shops,
  public.backup_log
restart identity;

select 'All stock data deleted' as result;
