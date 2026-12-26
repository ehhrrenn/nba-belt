# The NBA Belt

Last season's champion starts with the belt. Beat the team that has it and it's yours, until the playoffs start.

The site shows the belt's path through the season, each team's reigns and belt challenges, and when any team can next play for it. The idea was pitched by Amado DeHoyos and introduced by Shea Serrano in [After Review](https://afterreview.substack.com/p/week-9-introducing-the-nba-belt).

## Run it

    npm run update   # fetch the latest schedule and scores
    npm test
    npm start        # http://localhost:8000

Needs Node 22 and Python 3. There are no packages to install.

## Put it online

1. Merge to `main`.
2. In the repository's Settings, open Pages and set Source to GitHub Actions.

`.github/workflows/site.yml` then deploys on every push, and refreshes the scores through the evening and each morning.

## How it works

- `site/belt.js` replays the season to find every reign, then works out where the belt can go next. It walks the remaining schedule once, splitting the belt's odds between the two teams in each game, so the chances are exact for the given win probabilities.
- Win probabilities come from an Elo rating: 60% of last season's edge carried over, then updated by each result, with home court and back-to-backs counted. The settings were tuned on 2021-22 through 2025-26. Predicting each of those seasons with settings tuned on the others, it picked 66.0% of winners, against 65.1% for a version without carryover or rest. Injuries and trades aren't considered.
- `scripts/update-data.mjs` writes `site/data/season.json` from ESPN's public scoreboard.
- The tests check the replay against the Belt Games listed in the column through December 22, 2026.

- `site/espn.js` reads ESPN's lines, TV listings and live scores. The page also calls ESPN directly, so the next Belt Game stays current between scheduled updates. When a moneyline is posted, it replaces the rating for that game.

- `site/map.js` holds the base map and city positions. `scripts/make-map.mjs` regenerates it.

## Email updates

`scripts/updates.mjs` writes each team's email about the latest Belt Game on every deploy, laid out like the site. `scripts/pictures.mjs` photographs the belt, timeline and map from the real page and keeps them in `site/email/`, so older emails don't lose their pictures. The Cloudflare Worker in `worker/` handles sign-ups, checks for a new Belt Game every 5 minutes and sends the updates through Resend. The page hides the form until the Worker is up and has its key.

To set it up:

1. In Resend, add and verify `playforthebelt.com`, then create an API key with sending access only.
2. In Cloudflare, create a Worker from this repository with `worker` as the root directory and `belt-mail` as the name. The first deploy creates the database and `mail.playforthebelt.com`.
3. In that Worker's settings, add the key as a secret named `RESEND_API_KEY`.
4. In GitHub, create a fine-grained token for this repository only, with read and write access to Actions. Add it to the Worker as a secret named `GITHUB_TOKEN`. The Worker uses it to start score updates on time, because GitHub's own schedule can be late or skip runs.

Subscribers live only in the Worker's database. Sending stops at `DAILY_LIMIT` in `worker/wrangler.jsonc` and picks up again the next day.

## Each new season

Add the reigning champion to `CHAMPIONS` in `scripts/update-data.mjs`. The update stops with a reminder if it's missing.
