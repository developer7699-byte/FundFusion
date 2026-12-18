-- The generator behind every display id (docs/decisions/2026-12-18-display-numbers-replace-uuids-on-screen.md).
--
-- Named `gen_display_id` and never `display_id`: PostgreSQL treats `col(arg)`
-- and `arg.col` as interchangeable syntax, so a function sharing the column's
-- name is ambiguous inside the very `UPDATE` that backfills it.
--
-- VOLATILE on purpose. Marked IMMUTABLE the planner folds the call to a single
-- value per statement, and a backfill hands every row the same code.
CREATE OR REPLACE FUNCTION gen_display_id(prefix text)
RETURNS text
LANGUAGE plpgsql
VOLATILE
AS $$
DECLARE
  -- Crockford base32: no I, L, O or U, so 0/O and 1/I cannot be misread by a
  -- customer reading a code to support, or mistyped back into admin search.
  alphabet CONSTANT text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  n bigint;
  code text := '';
  i int;
BEGIN
  -- 13 hex characters of a FRESH uuid is 52 bits; the low 50 are consumed.
  -- Deliberately a new uuid and not the row's own id: the code must reveal
  -- nothing about the key it sits beside.
  --
  -- lpad to 16 leaves the top 3 hex digits zero, so the bit(64) is always
  -- positive and the shift below never sign-extends.
  n := ('x' || lpad(substr(replace(gen_random_uuid()::text, '-', ''), 1, 13),
                    16, '0'))::bit(64)::bigint;
  FOR i IN 1..10 LOOP
    code := substr(alphabet, (n & 31)::int + 1, 1) || code;
    n := n >> 5;
  END LOOP;
  RETURN prefix || code;
END;
$$;
