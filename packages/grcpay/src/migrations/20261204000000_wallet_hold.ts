import { Kysely } from 'kysely';

// Held wallets: `hold = 1` makes the funded processor park a funded
// wallet in `held` instead of forwarding it. The integrator later
// releases it (held → funded, hold = 2, normal forward) or cancels it
// (the usual refund-to-sender path).

// `hold`: 0 = an ordinary wallet, 1 = on hold, 2 = held and released.
// A released wallet keeps the 2 so it can't be cancelled afterwards.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('wallets')
    .addColumn('hold', 'integer', (col) => col.notNull().defaultTo(0))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('wallets').dropColumn('hold').execute();
}
