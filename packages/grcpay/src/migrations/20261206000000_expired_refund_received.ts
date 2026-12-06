import { Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // Older refunds recorded only the net payout (refund_amount), so their
  // gross receipts stay NULL.
  await db.schema.alterTable('wallets').addColumn('expired_refund_received', 'integer').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('wallets').dropColumn('expired_refund_received').execute();
}
