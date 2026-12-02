-- 0008_monthly_report_rpc.sql
-- Shared Expense MVP (Phase 5): Read-only Monthly Financial Report RPC
-- Computes monthly expense overview, category breakdown, member spending,
-- 6/12-month expense trend, and Asia/Jakarta-bounded settlement activity.

CREATE OR REPLACE FUNCTION public.get_monthly_report(
  p_space_id UUID,
  p_year INTEGER,
  p_month INTEGER,
  p_trend_months INTEGER DEFAULT 6
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_min_bigint CONSTANT NUMERIC := -9223372036854775808::NUMERIC;
  v_max_bigint CONSTANT NUMERIC :=  9223372036854775807::NUMERIC;
  v_member_count INTEGER;

  v_selected_start_date DATE;
  v_selected_end_date DATE;
  v_prev_start_date DATE;
  v_prev_end_date DATE;
  v_trend_start_date DATE;

  v_settle_start_ts TIMESTAMPTZ;
  v_settle_end_ts TIMESTAMPTZ;

  v_curr_total_num NUMERIC := 0;
  v_curr_count INTEGER := 0;
  v_prev_total_num NUMERIC := 0;
  v_prev_count INTEGER := 0;
  v_amount_change_num NUMERIC := 0;
  v_member_paid_sum_num NUMERIC := 0;
  v_category_sum_num NUMERIC := 0;

  v_active_settle_total_num NUMERIC := 0;
  v_active_settle_count INTEGER := 0;
  v_reversed_settle_total_num NUMERIC := 0;
  v_reversed_settle_count INTEGER := 0;
  v_period_end_active_total_num NUMERIC := 0;
  v_period_end_active_count INTEGER := 0;

  v_categories_json JSONB := '[]'::jsonb;
  v_members_json JSONB := '[]'::jsonb;
  v_trend_json JSONB := '[]'::jsonb;
  v_settlements_json JSONB := '[]'::jsonb;

  v_rec RECORD;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_space_id IS NULL THEN
    RAISE EXCEPTION 'Workspace ID is required';
  END IF;

  IF p_year IS NULL OR p_year < 2000 OR p_year > 2100 THEN
    RAISE EXCEPTION 'Report year must be between 2000 and 2100';
  END IF;

  IF p_month IS NULL OR p_month < 1 OR p_month > 12 THEN
    RAISE EXCEPTION 'Report month must be between 1 and 12';
  END IF;

  IF p_trend_months IS NULL OR p_trend_months NOT IN (6, 12) THEN
    RAISE EXCEPTION 'Trend period must be 6 or 12 months';
  END IF;

  IF NOT public.is_space_member(p_space_id) THEN
    RAISE EXCEPTION 'Access denied: user is not a member of this workspace';
  END IF;

  SELECT COUNT(*)
    INTO v_member_count
    FROM public.space_members sm
   WHERE sm.space_id = p_space_id;

  IF v_member_count <> 2 THEN
    RAISE EXCEPTION 'Workspace must have exactly 2 active members to generate monthly report (found %)', v_member_count;
  END IF;

  -- Calendar month boundaries for expense_date (DATE)
  v_selected_start_date := make_date(p_year, p_month, 1);
  v_selected_end_date := (v_selected_start_date + interval '1 month')::DATE;
  v_prev_start_date := (v_selected_start_date - interval '1 month')::DATE;
  v_prev_end_date := v_selected_start_date;
  v_trend_start_date := (v_selected_start_date - make_interval(months => p_trend_months - 1))::DATE;

  -- Exact Asia/Jakarta TIMESTAMPTZ boundaries for settlements.settled_at
  v_settle_start_ts := (v_selected_start_date::TIMESTAMP AT TIME ZONE 'Asia/Jakarta');
  v_settle_end_ts := (v_selected_end_date::TIMESTAMP AT TIME ZONE 'Asia/Jakarta');

  -- 1. Selected month & previous month expense overview (NUMERIC before BIGINT)
  SELECT COALESCE(SUM(e.total_amount), 0)::NUMERIC,
         COUNT(*)::INTEGER
    INTO v_curr_total_num, v_curr_count
    FROM public.expenses e
   WHERE e.space_id = p_space_id
     AND e.deleted_at IS NULL
     AND e.expense_date >= v_selected_start_date
     AND e.expense_date < v_selected_end_date;

  SELECT COALESCE(SUM(e.total_amount), 0)::NUMERIC,
         COUNT(*)::INTEGER
    INTO v_prev_total_num, v_prev_count
    FROM public.expenses e
   WHERE e.space_id = p_space_id
     AND e.deleted_at IS NULL
     AND e.expense_date >= v_prev_start_date
     AND e.expense_date < v_prev_end_date;

  v_amount_change_num := v_curr_total_num - v_prev_total_num;

  IF v_curr_total_num < v_min_bigint OR v_curr_total_num > v_max_bigint
     OR v_prev_total_num < v_min_bigint OR v_prev_total_num > v_max_bigint
     OR v_amount_change_num < v_min_bigint OR v_amount_change_num > v_max_bigint THEN
    RAISE EXCEPTION 'Monthly report calculation exceeds BIGINT bounds';
  END IF;

  -- 2. Category breakdown for selected month (enforces workspace category isolation)
  FOR v_rec IN
    SELECT c.id AS category_id,
           c.name AS category_name,
           c.icon AS category_icon,
           COALESCE(SUM(e.total_amount), 0)::NUMERIC AS total_amount_num,
           COUNT(*)::INTEGER AS tx_count
      FROM public.expenses e
      JOIN public.categories c
        ON c.id = e.category_id
       AND c.space_id = p_space_id
     WHERE e.space_id = p_space_id
       AND e.deleted_at IS NULL
       AND e.expense_date >= v_selected_start_date
       AND e.expense_date < v_selected_end_date
     GROUP BY c.id, c.name, c.icon
     ORDER BY total_amount_num DESC, c.name ASC, c.id ASC
  LOOP
    IF v_rec.total_amount_num < v_min_bigint OR v_rec.total_amount_num > v_max_bigint THEN
      RAISE EXCEPTION 'Monthly report calculation exceeds BIGINT bounds';
    END IF;

    v_category_sum_num := v_category_sum_num + v_rec.total_amount_num;

    v_categories_json := v_categories_json || jsonb_build_object(
      'category_id', v_rec.category_id,
      'category_name', v_rec.category_name,
      'category_icon', v_rec.category_icon,
      'total_amount', v_rec.total_amount_num::BIGINT,
      'transaction_count', v_rec.tx_count
    );
  END LOOP;

  IF v_category_sum_num <> v_curr_total_num THEN
    RAISE EXCEPTION 'Monthly category breakdown invariant violated';
  END IF;

  -- 3. Member spending (paid totals, paid counts, shares) ordered owner first
  FOR v_rec IN
    WITH members AS (
      SELECT sm.user_id,
             p.display_name,
             sm.role,
             sm.joined_at
        FROM public.space_members sm
        JOIN public.profiles p ON p.id = sm.user_id
       WHERE sm.space_id = p_space_id
    ),
    paid_agg AS (
      SELECT e.paid_by_user_id AS user_id,
             COALESCE(SUM(e.total_amount), 0)::NUMERIC AS total_paid_num,
             COUNT(*)::INTEGER AS paid_count
        FROM public.expenses e
       WHERE e.space_id = p_space_id
         AND e.deleted_at IS NULL
         AND e.expense_date >= v_selected_start_date
         AND e.expense_date < v_selected_end_date
       GROUP BY e.paid_by_user_id
    ),
    share_agg AS (
      SELECT es.user_id,
             COALESCE(SUM(es.share_amount), 0)::NUMERIC AS total_share_num
        FROM public.expense_shares es
        JOIN public.expenses e ON e.id = es.expense_id
       WHERE e.space_id = p_space_id
         AND e.deleted_at IS NULL
         AND e.expense_date >= v_selected_start_date
         AND e.expense_date < v_selected_end_date
       GROUP BY es.user_id
    )
    SELECT m.user_id,
           m.display_name,
           m.role,
           COALESCE(pa.total_paid_num, 0::NUMERIC) AS total_paid_num,
           COALESCE(pa.paid_count, 0) AS paid_count,
           COALESCE(sa.total_share_num, 0::NUMERIC) AS total_share_num
      FROM members m
      LEFT JOIN paid_agg pa ON pa.user_id = m.user_id
      LEFT JOIN share_agg sa ON sa.user_id = m.user_id
     ORDER BY
       CASE WHEN m.role = 'owner' THEN 0 ELSE 1 END ASC,
       m.joined_at ASC,
       m.user_id ASC
  LOOP
    IF v_rec.total_paid_num < v_min_bigint OR v_rec.total_paid_num > v_max_bigint
       OR v_rec.total_share_num < v_min_bigint OR v_rec.total_share_num > v_max_bigint THEN
      RAISE EXCEPTION 'Monthly report calculation exceeds BIGINT bounds';
    END IF;

    v_member_paid_sum_num := v_member_paid_sum_num + v_rec.total_paid_num;

    v_members_json := v_members_json || jsonb_build_object(
      'user_id', v_rec.user_id,
      'display_name', v_rec.display_name,
      'role', v_rec.role,
      'total_paid', v_rec.total_paid_num::BIGINT,
      'paid_count', v_rec.paid_count,
      'total_share', v_rec.total_share_num::BIGINT
    );
  END LOOP;

  IF v_member_paid_sum_num <> v_curr_total_num THEN
    RAISE EXCEPTION 'Monthly member spending invariant violated';
  END IF;

  -- 4. Monthly expense trend (6 or 12 months ending at selected month)
  FOR v_rec IN
    WITH months AS (
      SELECT gs::DATE AS month_start
        FROM generate_series(
          v_trend_start_date::TIMESTAMP,
          v_selected_start_date::TIMESTAMP,
          interval '1 month'
        ) AS gs
    ),
    monthly_agg AS (
      SELECT date_trunc('month', e.expense_date)::DATE AS month_start,
             COALESCE(SUM(e.total_amount), 0)::NUMERIC AS total_expense_num,
             COUNT(*)::INTEGER AS tx_count
        FROM public.expenses e
       WHERE e.space_id = p_space_id
         AND e.deleted_at IS NULL
         AND e.expense_date >= v_trend_start_date
         AND e.expense_date < v_selected_end_date
       GROUP BY date_trunc('month', e.expense_date)::DATE
    )
    SELECT to_char(m.month_start, 'YYYY-MM') AS year_month,
           COALESCE(ma.total_expense_num, 0::NUMERIC) AS total_expense_num,
           COALESCE(ma.tx_count, 0) AS tx_count
      FROM months m
      LEFT JOIN monthly_agg ma ON ma.month_start = m.month_start
     ORDER BY m.month_start ASC
  LOOP
    IF v_rec.total_expense_num < v_min_bigint OR v_rec.total_expense_num > v_max_bigint THEN
      RAISE EXCEPTION 'Monthly report calculation exceeds BIGINT bounds';
    END IF;

    v_trend_json := v_trend_json || jsonb_build_object(
      'year_month', v_rec.year_month,
      'total_expense', v_rec.total_expense_num::BIGINT,
      'transaction_count', v_rec.tx_count
    );
  END LOOP;

  -- 5. Event-based monthly settlement summary & history (Asia/Jakarta period boundaries)
  --    - Settlement creation event belongs to period if settled_at IN [start, end)
  --    - Reversal event belongs to period if status = 'reversed' AND reversed_at IN [start, end)
  --    - Effective status at period end (v_settle_end_ts):
  --      'reversed' only when status = 'reversed' AND reversed_at < v_settle_end_ts; otherwise 'active'.
  FOR v_rec IN
    SELECT s.id,
           s.from_user_id,
           pf.display_name AS from_display_name,
           s.to_user_id,
           pt.display_name AS to_display_name,
           s.amount,
           s.settled_at,
           s.note,
           CASE
             WHEN s.status = 'reversed' AND s.reversed_at < v_settle_end_ts THEN 'reversed'
             ELSE 'active'
           END AS effective_status,
           CASE
             WHEN s.status = 'reversed' AND s.reversed_at < v_settle_end_ts THEN s.reversed_at
             ELSE NULL
           END AS effective_reversed_at,
           CASE
             WHEN s.status = 'reversed' AND s.reversed_at < v_settle_end_ts THEN s.reversed_by
             ELSE NULL
           END AS effective_reversed_by,
           CASE
             WHEN s.status = 'reversed' AND s.reversed_at < v_settle_end_ts THEN s.reversal_reason
             ELSE NULL
           END AS effective_reversal_reason,
           CASE
             WHEN s.status = 'reversed'
                  AND s.reversed_at >= v_settle_start_ts
                  AND s.reversed_at < v_settle_end_ts THEN s.reversed_at
             ELSE s.settled_at
           END AS event_at
      FROM public.settlements s
      JOIN public.profiles pf ON pf.id = s.from_user_id
      JOIN public.profiles pt ON pt.id = s.to_user_id
     WHERE s.space_id = p_space_id
       AND (
         (s.settled_at >= v_settle_start_ts AND s.settled_at < v_settle_end_ts)
         OR
         (s.status = 'reversed' AND s.reversed_at >= v_settle_start_ts AND s.reversed_at < v_settle_end_ts)
       )
     ORDER BY event_at DESC, s.created_at DESC, s.id DESC
  LOOP
    IF v_rec.effective_status = 'active' THEN
      v_active_settle_total_num := v_active_settle_total_num + v_rec.amount::NUMERIC;
      v_active_settle_count := v_active_settle_count + 1;
    ELSE
      v_reversed_settle_total_num := v_reversed_settle_total_num + v_rec.amount::NUMERIC;
      v_reversed_settle_count := v_reversed_settle_count + 1;
    END IF;

    IF v_active_settle_total_num < v_min_bigint OR v_active_settle_total_num > v_max_bigint
       OR v_reversed_settle_total_num < v_min_bigint OR v_reversed_settle_total_num > v_max_bigint THEN
      RAISE EXCEPTION 'Monthly report calculation exceeds BIGINT bounds';
    END IF;

    v_settlements_json := v_settlements_json || jsonb_build_object(
      'id', v_rec.id,
      'from_user_id', v_rec.from_user_id,
      'from_display_name', v_rec.from_display_name,
      'to_user_id', v_rec.to_user_id,
      'to_display_name', v_rec.to_display_name,
      'amount', v_rec.amount,
      'settled_at', v_rec.settled_at,
      'note', v_rec.note,
      'status', v_rec.effective_status,
      'reversed_at', v_rec.effective_reversed_at,
      'reversed_by', v_rec.effective_reversed_by,
      'reversal_reason', v_rec.effective_reversal_reason
    );
  END LOOP;

  -- Cumulative active settlements as of period end (v_settle_end_ts)
  SELECT COALESCE(SUM(s.amount), 0)::NUMERIC,
         COUNT(*)::INTEGER
    INTO v_period_end_active_total_num, v_period_end_active_count
    FROM public.settlements s
   WHERE s.space_id = p_space_id
     AND s.settled_at < v_settle_end_ts
     AND (
       s.status = 'active'
       OR (s.status = 'reversed' AND s.reversed_at >= v_settle_end_ts)
     );

  IF v_period_end_active_total_num < v_min_bigint
     OR v_period_end_active_total_num > v_max_bigint THEN
    RAISE EXCEPTION 'Monthly report calculation exceeds BIGINT bounds';
  END IF;

  RETURN jsonb_build_object(
    'overview', jsonb_build_object(
      'year', p_year,
      'month', p_month,
      'year_month', to_char(v_selected_start_date, 'YYYY-MM'),
      'total_expense', v_curr_total_num::BIGINT,
      'transaction_count', v_curr_count,
      'previous_total_expense', v_prev_total_num::BIGINT,
      'previous_transaction_count', v_prev_count,
      'amount_change', v_amount_change_num::BIGINT
    ),
    'categories', v_categories_json,
    'members', v_members_json,
    'trend', v_trend_json,
    'settlement_summary', jsonb_build_object(
      'active_total', v_active_settle_total_num::BIGINT,
      'active_count', v_active_settle_count,
      'reversed_total', v_reversed_settle_total_num::BIGINT,
      'reversed_count', v_reversed_settle_count,
      'period_end_active_total', v_period_end_active_total_num::BIGINT,
      'period_end_active_count', v_period_end_active_count
    ),
    'settlements', v_settlements_json
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_monthly_report(UUID, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_monthly_report(UUID, INTEGER, INTEGER, INTEGER) TO authenticated;
