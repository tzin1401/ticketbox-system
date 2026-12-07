# Oversell load test (k6)

Many buyers try to buy the same limited ticket type at the same instant.
The test passes when no more orders succeed than there are tickets, every other
buyer gets `409 sold out`, and the database counters match the orders.

## Run

```bash
npm run start:deps && npm run db:migrate && npm run db:seed
npm run build && node dist/apps/api/src/main.js        # API on :3000

node tools/loadtest/oversell-db.mjs setup 50            # prints concertId + ticketTypeId
k6 run -e CONCERT_ID=<id> -e TICKET_TYPE_ID=<id> -e CAPACITY=50 -e BUYERS=200 \
  tools/loadtest/oversell.k6.js
node tools/loadtest/oversell-db.mjs verify <ticketTypeId>   # exits 1 if oversold
```

No local k6? Use Docker: `docker run --rm --network host -v "$PWD/tools/loadtest:/scripts" grafana/k6 run ... /scripts/oversell.k6.js`

## Results (local machine, single API instance, 2026-12-07)

| Buyers | Tickets | Orders created | Rejected (409) | Errors | Checkout p95 | DB consistent |
|---|---|---|---|---|---|---|
| 200 | 50 | 50 | 150 | 0 | 634 ms | yes |
| 500 | 100 | 100 | 400 | 0 | 1.25 s | yes |
