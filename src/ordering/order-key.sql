-- order_key(n): the order key of the nth row (0-based) of a scope, as fractional-indexing writes consecutive keys
-- (a0…az, b00…bzz, c000…czzz). Paste into a data migration that gives existing rows their keys — create it in pg_temp
-- at the top, use it, and drop it at the end; it is never a lasting database object:
--
--   UPDATE categories c SET sort_key = pg_temp.order_key(o.n)
--   FROM (SELECT id, row_number() OVER (PARTITION BY parent_id ORDER BY sort_order, created_at) - 1 AS n
--         FROM categories) o
--   WHERE c.id = o.id;
--   DROP FUNCTION pg_temp.order_key(int);
--
-- Checked on PostgreSQL 18 against fractional-indexing's first 5,000 consecutive keys (identical, ascending under COLLATE "C").
CREATE FUNCTION pg_temp.order_key(n int) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  digits constant text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  width int;
  head text;
  rest int := n;
  body text := '';
BEGIN
  IF n < 62 THEN width := 1; head := 'a';
  ELSIF n < 62 + 3844 THEN width := 2; head := 'b'; rest := n - 62;
  ELSIF n < 62 + 3844 + 238328 THEN width := 3; head := 'c'; rest := n - 62 - 3844;
  ELSE RAISE EXCEPTION 'order_key: % rows in one scope is more than it covers', n;
  END IF;
  FOR i IN 1..width LOOP
    body := substr(digits, rest % 62 + 1, 1) || body;
    rest := rest / 62;
  END LOOP;
  RETURN head || body;
END;
$$;
