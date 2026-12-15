# Anchorline Capital: news-driven paper-trading pilot

A system that reads US company news, decides whether to trade, and places the orders by itself in an Alpaca **paper** account. No real money is used. The pilot runs from 14 to 18 December 2026.

**Live dashboard:** https://alpacatrading-brown.vercel.app/

## How it works

Every 15 minutes while the US market is open (8:00 pm to 2:30 am IST), GitHub Actions runs one cycle:

1. **Read rule changes.** Email from the pilot address can change the rules (see below).
2. **Read the news.** 104 sources: SEC filings and the press-release feed for each of 52 companies (`data/sources.json`).
3. **Label it.** Gemini (gemini-3.5-flash-lite) groups and labels the news. It never sees the portfolio and makes no trading decision.
4. **Decide.** Plain code applies the rules in `src/rules.js` to every event.
5. **Trade.** Shares that are due are sold first, then new buys are placed as limit orders.
6. **Record.** Every decision, including every decision not to trade, is saved with its reason in `data/decisions.json`.

A report is emailed once each weekday, before the market opens at 8:00 pm IST. The job tries several times between 7:00 and 7:30 pm, because GitHub can start jobs late; only the first run sends. It opens with the figures at a glance, then a bar for each gain or loss, then what was sold, bought and passed on, and why. Examples are in `samples/`.

## Rules

Locked, and cannot be changed by email:
- Cash never goes below zero.
- Every decision has a written reason.
- Every position opens on a specific news event, with its link.

Starting values, which an email can change:
- No stock above 10% of the portfolio. An email can raise this to 25% at most, a deliberate safety limit.
- Each new position is 5% of the portfolio.
- Shares are sold one trading day after they were bought.
- One approved source is enough: the company's own news or its SEC filing. If sources disagree, only an SEC filing can settle it.
- Buy orders are limited to 1% above the last price, and sell orders to 1% below it.

Strong news means a regulator's final decision, a firm contract or a business deal, a raised forecast, or a raised dividend or buyback. Trial results, applications under review, partnerships without an order and unchanged dividends do not count.

An email can also set an amount to keep in cash, a limit per trade, per day or on the number of stocks, stocks or sectors to avoid, and a pause on new buys. Changes can have start and end dates. Gemini reads the email, then code checks the sender, the number, the dates and the locked rules. Each request and its result appear in the next report. Email text is not stored.

## Dashboard

One link, three views, no login: `?view=karthik` (everything), `?view=family` (one family's share) and `?view=anand` (summary). The 14 client families are fictional.

## Known limits

- **Earnings results cannot trigger a buy**, because there is no source for analysts' expectations.
- The sources were approved by the pilot team, not by the committee. A company's own news is not independent evidence.
- Sources are not yet trusted less after bad trades.
- Negative news never triggers a trade.
- Prices come from one exchange (IEX) and must be under 15 minutes old.
- US market holidays are not handled. None fall in the pilot week.
- Scheduled runs on GitHub can start many hours late or not at all, so an outside timer also starts them. The report never goes out before 7:00 pm IST on a weekday; if every try is late, it is sent late rather than not at all.
- A finished trade is a sale that sells every share. A part sale does not count; shares bought in more than one go and sold together count as one trade.
- Sales are limit orders, never market orders.
- On the day the pilot is closed, the portfolio is valued at the prices its stocks actually sold for.
- The close date is the `CLOSE_DATE` setting in GitHub (Settings > Secrets and variables > Actions > Variables), as YYYY-MM-DD. No buy is made whose sale would fall after it, so every stock is due to be sold by the close. It is not written in the code. Shares still unsold at the close count at the closing price of the last trading day. The first report after the close states the final value.

## Run it yourself

Needs Node 20.12 or later.

1. `npm install`, then copy `.env.example` to `.env` and fill it in. Never commit `.env`.
2. `npm test` runs the tests without using the network.
3. `npm run dashboard` shows the dashboard at http://localhost:4310.
4. `npm run cycle` runs one cycle during market hours.
5. `npm run report -- --test` emails a labelled sample to your own address only.

`samples/` holds two example reports with invented figures. `spikes/` holds small checks used while building.

## Deploy

This folder must be the root of the repository.

- **GitHub:** add these repository secrets: `ALPACA_KEY_ID`, `ALPACA_SECRET_KEY`, `GEMINI_API_KEY`, `EMAIL_FROM` (also the contact address sent to SEC), `EMAIL_TO`, `EMAIL_APP_PASSWORD` and `STOP_SWITCH`.
- **Stop switch:** trading runs only while `STOP_SWITCH` is `off`. Any other value stops it.
- **Vercel:** import the repository with the default settings. The dashboard needs no keys.
