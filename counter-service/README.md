# Puff Buddy aggregate usage

`https://counts.forbiddenfungames.com/count` accepts one fixed feature name per POST from the production app. The Pages Function uses D1’s UTC date and increments a daily total. D1 stores the day, feature name and total for each counter. Individual actions, journal contents, search terms and browser identifiers have no database rows or columns.

## Deployment

Run the following from `counter-service/` using Wrangler signed in to the Forbidden Fun Games Cloudflare account. Create the production resources once. Select the existing resources on subsequent releases.

```sh
npx wrangler pages project create puff-usage-counts --production-branch main
npx wrangler d1 create puff-usage-counts --jurisdiction eu
cp wrangler.example.toml wrangler.toml
```

Set `database_id` in `wrangler.toml` to the UUID returned by D1. Apply the migration and deploy the Function together with the static 404 page.

```sh
npx wrangler d1 migrations apply COUNTS --remote
npx wrangler pages deploy public --project-name puff-usage-counts --branch main
```

In **Workers & Pages → puff-usage-counts → Custom domains**, add `counts.forbiddenfungames.com`. At the existing authoritative DNS provider, create a CNAME for `counts` to the production `pages.dev` hostname Cloudflare displays. Wait for the custom domain to show **Active** and for HTTPS to work. A GET to `/count` with the app’s Origin returns 405 and has no effect on totals. Then set the app’s `VITE_AGGREGATE_COUNTS_URL` build variable to `https://counts.forbiddenfungames.com/count` and deploy the app. A failure to count an action has no effect on the journal. [Cloudflare custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/) · [D1 data location](https://developers.cloudflare.com/d1/configuration/data-location/)

The Function emits no application logs and has no Analytics Engine, Logpush or tail-consumer binding. Cloudflare’s Pages Functions offer live-tail diagnostics without persistent log storage. Keep request capture and exports disabled. Cloudflare processes network metadata to serve the request. [Pages Functions logging](https://developers.cloudflare.com/pages/functions/debugging-and-logging/)

## Private daily report

In the Cloudflare dashboard, open **D1 SQL database → puff-usage-counts → Studio** using an account with database access. Run this query, or use the same query with `npx wrangler d1 execute COUNTS --remote --command`.

```sql
SELECT * FROM daily_usage_report ORDER BY day DESC LIMIT 30;
```

Each row shows six action totals for an active UTC date. `app_opened` counts a fresh app document once when it first becomes visible. Reloads identified by the browser, returning to an existing tab, and navigation between screens do not add another open. Opening the app in two new tabs can contribute two opens. Tabs that stay hidden contribute none.

The `app_opened` column is blank (SQL `NULL`) on dates before the first recorded open. The first day covers only the time after rollout. On later active dates, zero means no opens were recorded. A date with no events has no row. The public endpoint accepts increments and provides no read or reporting route.

Use these totals for action volume. GA4 separately receives opted-in actions, so adding its event counts would count some actions twice. A person can start or finish several journal sessions, and a session can cross midnight. These counters do not identify people or measure individual completion rates. Browser opt-outs, blocked or dropped requests, and automated submissions can affect the totals. The Origin check restricts ordinary browser submissions and does not authenticate a person.
