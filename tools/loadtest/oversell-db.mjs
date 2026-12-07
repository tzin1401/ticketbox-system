// Prepare or verify the oversell load test.
//   node tools/loadtest/oversell-db.mjs setup [capacity]   -> prints {"concertId","ticketTypeId","capacity"}
//   node tools/loadtest/oversell-db.mjs verify <ticketTypeId>  -> exits 1 if tickets were oversold
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const [mode, arg] = process.argv.slice(2);

async function setup(capacity) {
  const concert = await prisma.concert.findFirst({
    where: { status: 'PUBLISHED', startsAt: { gt: new Date() } },
    orderBy: { startsAt: 'asc' },
    select: { id: true },
  });
  if (!concert) throw new Error('No upcoming published concert. Run `npm run db:seed` first.');

  const now = Date.now();
  const ticketType = await prisma.ticketType.create({
    data: {
      concertId: concert.id,
      code: `LOADTEST-${now}`,
      name: 'Load test limited ticket',
      priceVnd: 100000,
      totalQuantity: capacity,
      maxPerUser: 1,
      saleStartsAt: new Date(now - 60_000),
      saleEndsAt: new Date(now + 24 * 3_600_000),
      status: 'ACTIVE',
    },
    select: { id: true },
  });
  console.log(JSON.stringify({ concertId: concert.id, ticketTypeId: ticketType.id, capacity }));
}

async function verify(ticketTypeId) {
  const tt = await prisma.ticketType.findUniqueOrThrow({
    where: { id: ticketTypeId },
    select: { totalQuantity: true, reservedQuantity: true, soldQuantity: true },
  });
  const held = await prisma.orderItem.aggregate({
    where: { ticketTypeId, order: { status: { in: ['PENDING_PAYMENT', 'PAID'] } } },
    _sum: { quantity: true },
  });
  const heldByOrders = held._sum.quantity ?? 0;
  const counters = tt.reservedQuantity + tt.soldQuantity;
  const ok = heldByOrders <= tt.totalQuantity && counters <= tt.totalQuantity && counters === heldByOrders;
  console.log(
    JSON.stringify({ capacity: tt.totalQuantity, heldByOrders, reservedPlusSold: counters, oversold: !ok }),
  );
  if (!ok) process.exitCode = 1;
}

try {
  if (mode === 'setup') await setup(Number(arg ?? 50));
  else if (mode === 'verify' && arg) await verify(arg);
  else throw new Error('Usage: oversell-db.mjs setup [capacity] | verify <ticketTypeId>');
} finally {
  await prisma.$disconnect();
}
