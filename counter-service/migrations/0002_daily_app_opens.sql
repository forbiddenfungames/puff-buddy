CREATE TABLE daily_app_opens (
  day TEXT NOT NULL PRIMARY KEY CHECK(day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  total INTEGER NOT NULL CHECK(typeof(total) = 'integer' AND total BETWEEN 1 AND 2147483647)
) WITHOUT ROWID;

DROP VIEW daily_usage_report;
CREATE VIEW daily_usage_report AS
WITH counts AS (
  SELECT day, event, total FROM daily_counts
  UNION ALL
  SELECT day, 'app_opened', total FROM daily_app_opens
)
SELECT day,
  SUM(CASE WHEN event = 'journal_started' THEN total ELSE 0 END) AS journal_started,
  SUM(CASE WHEN event = 'journal_finished' THEN total ELSE 0 END) AS journal_finished,
  SUM(CASE WHEN event = 'journal_resumed' THEN total ELSE 0 END) AS journal_resumed,
  SUM(CASE WHEN event = 'history_searched' THEN total ELSE 0 END) AS history_searched,
  SUM(CASE WHEN event = 'statistics_opened' THEN total ELSE 0 END) AS statistics_opened,
  CASE WHEN day >= (SELECT MIN(day) FROM daily_app_opens)
       THEN SUM(CASE WHEN event = 'app_opened' THEN total ELSE 0 END)
  END AS app_opened
FROM counts
GROUP BY day;
