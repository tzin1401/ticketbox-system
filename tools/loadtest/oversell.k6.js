// k6 load test: many buyers race for a limited ticket type at the same instant.
// Pass: no more orders succeed than there are tickets, and no unexpected errors.
//
//   k6 run -e CONCERT_ID=... -e TICKET_TYPE_ID=... -e CAPACITY=50 -e BUYERS=200 tools/loadtest/oversell.k6.js
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const CONCERT_ID = __ENV.CONCERT_ID;
const TICKET_TYPE_ID = __ENV.TICKET_TYPE_ID;
const CAPACITY = Number(__ENV.CAPACITY || 50);
const BUYERS = Number(__ENV.BUYERS || 200);

const ordersCreated = new Counter('orders_created');
const soldOut = new Counter('orders_rejected_sold_out');
const unexpected = new Counter('orders_unexpected_error');

export const options = {
  setupTimeout: '5m',
  scenarios: {
    // One iteration per buyer, all VUs start together to maximise contention.
    rush: { executor: 'per-vu-iterations', vus: BUYERS, iterations: 1, maxDuration: '2m' },
  },
  thresholds: {
    orders_created: [`count<=${CAPACITY}`],
    orders_unexpected_error: ['count==0'],
    // Also reports checkout latency on its own (setup login traffic excluded).
    'http_req_duration{name:create_order}': ['p(95)<2000'],
  },
};

const JSON_HEADERS = { 'Content-Type': 'application/json' };

export function setup() {
  if (!CONCERT_ID || !TICKET_TYPE_ID) throw new Error('CONCERT_ID and TICKET_TYPE_ID are required');
  const run = Date.now();
  const tokens = [];
  for (let start = 0; start < BUYERS; start += 25) {
    const users = [];
    for (let i = start; i < Math.min(start + 25, BUYERS); i++) {
      users.push({ email: `loadtest-${run}-${i}@ticketbox.test`, password: 'LoadTest#2026', displayName: `Buyer ${i}` });
    }
    http.batch(users.map((u) => ['POST', `${BASE_URL}/auth/register`, JSON.stringify(u), { headers: JSON_HEADERS }]));
    const logins = http.batch(
      users.map((u) => [
        'POST',
        `${BASE_URL}/auth/login`,
        JSON.stringify({ email: u.email, password: u.password }),
        { headers: JSON_HEADERS },
      ]),
    );
    for (const res of logins) {
      if (res.status !== 200) throw new Error(`login failed: ${res.status} ${res.body}`);
      tokens.push(res.json('accessToken'));
    }
  }
  return { tokens };
}

export default function (data) {
  const token = data.tokens[__VU - 1];
  const res = http.post(
    `${BASE_URL}/checkout/orders`,
    JSON.stringify({
      concertId: CONCERT_ID,
      idempotencyKey: `loadtest-vu-${__VU}`,
      items: [{ ticketTypeId: TICKET_TYPE_ID, quantity: 1 }],
    }),
    { headers: { ...JSON_HEADERS, Authorization: `Bearer ${token}` }, tags: { name: 'create_order' } },
  );

  if (res.status === 201) ordersCreated.add(1);
  else if (res.status === 409) soldOut.add(1);
  else unexpected.add(1);

  check(res, { 'created or sold out': (r) => r.status === 201 || r.status === 409 });
}
