import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WalletReleaseServiceClass, WalletReleaseError } from '../../../src/services/wallet/walletReleaseService';
import { Wallet, WalletHold, WalletStatus } from '../../../src/models/Wallet';
import { db } from '../../../src/lib/db';
import { setupTestDb, truncateAll, insertWallet } from '../../helpers/db';

const mockEmit = vi.hoisted(() => vi.fn());
vi.mock('../../../src/lib/event', () => ({
  getEventEmitter: () => ({ emit: mockEmit, on: vi.fn() }),
}));

const RECIPIENT = 'Srecipient_addr_234567890abcdefg12';

async function readWallet(id: bigint) {
  return db.selectFrom('wallets').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
}

describe('WalletReleaseService', () => {
  const service = new WalletReleaseServiceClass();

  beforeAll(setupTestDb);
  beforeEach(async () => {
    vi.clearAllMocks();
    await truncateAll();
  });

  const PAID = { amount_required: BigInt(1_000_000_000), amount_recieved: BigInt(1_000_000_000) };

  it('hands a held wallet back to the forward path', async () => {
    const row = await insertWallet({
      status: WalletStatus.held, recipient: RECIPIENT, hold: WalletHold.held, ...PAID,
    });

    await service.releaseWallet(Wallet.fromRow(row));

    const after = await readWallet(row.id);
    expect(after.status).toBe(WalletStatus.funded);
    expect(after.hold).toBe(WalletHold.released);
    expect(mockEmit).toHaveBeenCalledWith('log', expect.objectContaining({
      walletId: Number(row.id),
      action: 'status',
      oldStatus: WalletStatus.held,
      newStatus: WalletStatus.funded,
    }));
  });

  // The funded processor parks a wallet one tick after it is funded. A
  // release that lands in between must go through: refusing it would
  // leave the wallet to be parked forever.
  it('clears the hold of a funded wallet that was not parked yet', async () => {
    const row = await insertWallet({
      status: WalletStatus.funded, recipient: RECIPIENT, hold: WalletHold.held, ...PAID,
    });

    await service.releaseWallet(Wallet.fromRow(row));

    const after = await readWallet(row.id);
    expect(after.status).toBe(WalletStatus.funded);
    expect(after.hold).toBe(WalletHold.released);
  });

  // A hold can outlast the wallet's lifespan, and the expiry path
  // refunds the buyer of any wallet past it whose forward fails once.
  it('gives the payout a fresh lifespan, counted from the release', async () => {
    const created = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
    const row = await insertWallet({
      status: WalletStatus.held, recipient: RECIPIENT, hold: WalletHold.held, lifespan_seconds: 86_400, created_at: created, ...PAID,
    });

    await service.releaseWallet(Wallet.fromRow(row));

    const after = await readWallet(row.id);
    const expiresAt = new Date(after.created_at).getTime() + Number(after.lifespan_seconds) * 1000;
    expect(expiresAt).toBeGreaterThan(Date.now() + 86_000 * 1000);
  });

  // The request's copy of the wallet dates from its auth. The wallet
  // can get parked before the release runs, and since consumers were
  // already told `held`, they are owed the event that it left.
  it('reports held → funded when the wallet was parked after the caller read it', async () => {
    const row = await insertWallet({
      status: WalletStatus.held, recipient: RECIPIENT, hold: WalletHold.held, ...PAID,
    });
    const stale = Wallet.fromRow({ ...row, status: WalletStatus.funded });

    await service.releaseWallet(stale);

    expect(mockEmit).toHaveBeenCalledWith('log', expect.objectContaining({
      action: 'status', oldStatus: WalletStatus.held, newStatus: WalletStatus.funded,
    }));
  });

  it('refuses when the confirmed balance no longer covers the invoice', async () => {
    const row = await insertWallet({
      status: WalletStatus.held,
      recipient: RECIPIENT,
      hold: WalletHold.held,
      amount_required: BigInt(1_000_000_000),
      amount_recieved: BigInt(400_000_000),
    });

    await expect(service.releaseWallet(Wallet.fromRow(row))).rejects.toBeInstanceOf(WalletReleaseError);
    expect((await readWallet(row.id)).status).toBe(WalletStatus.held);
  });

  it('refuses a funded wallet that was never held', async () => {
    const row = await insertWallet({ status: WalletStatus.funded, recipient: RECIPIENT, ...PAID });

    await expect(service.releaseWallet(Wallet.fromRow(row))).rejects.toBeInstanceOf(WalletReleaseError);
  });

  it.each([
    WalletStatus.new,
    WalletStatus.expired,
    WalletStatus.processed,
  ])('refuses a %s wallet and leaves it untouched', async (status) => {
    const row = await insertWallet({
      status, recipient: RECIPIENT, hold: WalletHold.held, ...PAID,
    });

    await expect(service.releaseWallet(Wallet.fromRow(row))).rejects.toBeInstanceOf(WalletReleaseError);

    const after = await readWallet(row.id);
    expect(after.status).toBe(status);
    expect(after.hold).toBe(WalletHold.held);
    expect(mockEmit).not.toHaveBeenCalled();
  });
});
