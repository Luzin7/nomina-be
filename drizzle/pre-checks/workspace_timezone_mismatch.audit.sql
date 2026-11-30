WITH differing_accounts AS (
  SELECT a.id, a.workspace_id, a.time_zone AS account_timezone,
         w.time_zone AS workspace_timezone
  FROM accounts a
  JOIN workspaces w ON w.id = a.workspace_id
  WHERE a.time_zone IS DISTINCT FROM w.time_zone
)
SELECT
  COUNT(*) AS accounts_with_different_timezones,
  COUNT(DISTINCT workspace_id) AS affected_workspaces,
  (SELECT COUNT(*) FROM recurring_transactions r
   JOIN differing_accounts a ON a.id = r.account_id) AS recurring_rules,
  (SELECT COUNT(*) FROM recurring_transactions r
   JOIN differing_accounts a ON a.id = r.account_id
   WHERE (r.start_date AT TIME ZONE a.account_timezone)::date
      <> (r.start_date AT TIME ZONE a.workspace_timezone)::date) AS rules_with_different_start_days,
  (SELECT COUNT(*) FROM transactions t
   JOIN differing_accounts a ON a.id = t.account_id
   WHERE (t.date AT TIME ZONE a.account_timezone)::date
      <> (t.date AT TIME ZONE a.workspace_timezone)::date) AS transactions_with_different_days
FROM differing_accounts;
