-- Run the reminder job every 15 minutes instead of hourly at :05, so a
-- 19:30 reminder goes out by 19:45 rather than at 20:05.
select cron.alter_job(
  (select jobid from cron.job where jobname = 'forkcast-notify'),
  schedule := '*/15 * * * *'
);
