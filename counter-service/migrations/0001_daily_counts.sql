CREATE TABLE daily_counts (
  day TEXT NOT NULL CHECK(day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  event TEXT NOT NULL CHECK(event IN ('journal_started', 'journal_finished', 'journal_resumed', 'history_searched', 'statistics_opened')),
  total INTEGER NOT NULL CHECK(typeof(total) = 'integer' AND total BETWEEN 1 AND 2147483647),
  PRIMARY KEY(day, event)
) WITHOUT ROWID;

CREATE VIEW daily_usage_report AS
SELECT day,
  SUM(CASE WHEN event = 'journal_started' THEN total ELSE 0 END) AS journal_started,
  SUM(CASE WHEN event = 'journal_finished' THEN total ELSE 0 END) AS journal_finished,
  SUM(CASE WHEN event = 'journal_resumed' THEN total ELSE 0 END) AS journal_resumed,
  SUM(CASE WHEN event = 'history_searched' THEN total ELSE 0 END) AS history_searched,
  SUM(CASE WHEN event = 'statistics_opened' THEN total ELSE 0 END) AS statistics_opened
FROM daily_counts
GROUP BY day;
