import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { hashToken } from '../../../src/lib/walletToken';
import { WalletHold, WalletStatus } from '../../../src/models/Wallet';

const HOLD_KEY = 'integration-hold-key';
const VALID_TOKEN = 'integration-test-token-raw-value';
const VALID_TOKEN_HASH = hashToken(VALID_TOKEN);
const ADDRESS = 'Sheld_address_34567890abcdefghijkl';
const RECIPIENT = 'SBqubTKufqwpupnZsvzC3kSv9MCLrFXEUz';

// config is read once at import, so the key has to be in the
// environment before anything loads it.
const mockRpc = vi.hoisted(() => {
  process.env.HOLD_KEY = 'integration-hold-key';
  return {
    getWalletInfo: vi.fn(),
    getNewAddress: vi.fn(),
    keyPoolRefill: vi.fn(),
    getReceivedByAddress: vi.fn().mockResolvedValue(0),
    setTXfee: vi.fn(),
    sendToAddress: vi.fn(),
    validateAddress: vi.fn(),
  };
});

vi.mock('../../../src/lib/gridcoin', () => ({
  rpc: mockRpc,
  connect: vi.fn().mockResolvedValue(true),
}));

// eslint-disable-next-line import/first
import { app } from '../../../src/api';
// eslint-disable-next-line import/first
import { db } from '../../../src/lib/db';
// eslint-disable-next-line import/first
import { setupTestDb, truncateAll, insertWallet } from '../../helpers/db';

const request = supertest(app);

function create(attributes: Record<string, unknown>, key?: string) {
  const req = request.post('/wallets').set('Content-Type', 'application/vnd.api+json');
  if (key) req.set('X-Hold-Key', key);
  return req.send({ data: { type: 'wallets', attributes } });
}

async function statusOf(id: bigint) {
  return db.selectFrom('wallets').select(['status', 'hold']).where('id', '=', id).executeTakeFirstOrThrow();
}

describe('held wallets', () => {
  beforeAll(setupTestDb);
  beforeEach(async () => {
    vi.clearAllMocks();
    await truncateAll();
    mockRpc.getNewAddress.mockResolvedValue(ADDRESS);
    mockRpc.validateAddress.mockResolvedValue({ isvalid: true });
  });

  describe('POST /wallets with hold', () => {
    it('creates a held wallet when the hold key matches', async () => {
      const res = await create({ amountRequired: 10, recipient: RECIPIENT, hold: true }, HOLD_KEY);

      expect(res.status).toBe(201);
      expect(res.body.data.attributes.hold).toBe(true);
      const row = await db.selectFrom('wallets').selectAll().where('address', '=', ADDRESS).executeTakeFirstOrThrow();
      expect(row.hold).toBe(WalletHold.held);
      expect(row.status).toBe('new');
    });

    it.each([
      ['no key', undefined],
      ['a wrong key', 'not-the-key'],
    ])('refuses with 403 on %s and mints nothing', async (_label, key) => {
      const res = await create({ amountRequired: 10, recipient: RECIPIENT, hold: true }, key);

      expect(res.status).toBe(403);
      expect(mockRpc.getNewAddress).not.toHaveBeenCalled();
      expect(await db.selectFrom('wallets').selectAll().execute()).toHaveLength(0);
    });

    // Without strict(), Joi would accept "false" as a boolean, and the
    // raw string is truthy.
    it('refuses a hold that is not a JSON boolean (400)', async () => {
      const res = await create({ amountRequired: 10, recipient: RECIPIENT, hold: 'false' }, HOLD_KEY);

      expect(res.status).toBe(400);
      expect(mockRpc.getNewAddress).not.toHaveBeenCalled();
    });

    it('refuses a hold without a recipient (400)', async () => {
      const res = await create({ amountRequired: 10, hold: true }, HOLD_KEY);

      expect(res.status).toBe(400);
    });

    it('leaves an ordinary wallet unheld and needs no key', async () => {
      const res = await create({ amountRequired: 10, recipient: RECIPIENT });

      expect(res.status).toBe(201);
      expect(res.body.data.attributes.hold).toBe(false);
    });
  });

  describe('POST /wallets/:address/release', () => {
    it('releases a held wallet when the token matches', async () => {
      const row = await insertWallet({
        address: ADDRESS, recipient: RECIPIENT, status: WalletStatus.held, hold: WalletHold.held, token_hash: VALID_TOKEN_HASH, amount_recieved: BigInt(1_000_000_000),
      });

      const res = await request.post(`/wallets/${ADDRESS}/release`).set('X-Wallet-Token', VALID_TOKEN);

      expect(res.status).toBe(204);
      expect(await statusOf(row.id)).toEqual({ status: 'funded', hold: WalletHold.released });
    });

    it('rejects without a token (401)', async () => {
      const row = await insertWallet({
        address: ADDRESS, recipient: RECIPIENT, status: WalletStatus.held, hold: WalletHold.held, token_hash: VALID_TOKEN_HASH, amount_recieved: BigInt(1_000_000_000),
      });

      const res = await request.post(`/wallets/${ADDRESS}/release`);

      expect(res.status).toBe(401);
      expect((await statusOf(row.id)).status).toBe('held');
    });

    it('returns 409 for a wallet that is not held', async () => {
      await insertWallet({
        address: ADDRESS, recipient: RECIPIENT, status: WalletStatus.new, hold: WalletHold.held, token_hash: VALID_TOKEN_HASH,
      });

      const res = await request.post(`/wallets/${ADDRESS}/release`).set('X-Wallet-Token', VALID_TOKEN);

      expect(res.status).toBe(409);
    });
  });

  it('DELETE sends a held wallet down the refund path', async () => {
    const row = await insertWallet({
      address: ADDRESS, recipient: RECIPIENT, status: WalletStatus.held, hold: WalletHold.held, token_hash: VALID_TOKEN_HASH, amount_recieved: BigInt(1_000_000_000),
    });

    const res = await request.delete(`/wallets/${ADDRESS}`).set('X-Wallet-Token', VALID_TOKEN);

    expect(res.status).toBe(204);
    expect((await statusOf(row.id)).status).toBe('expired');
    const after = await request.get(`/wallets/${ADDRESS}`).set('X-Wallet-Token', VALID_TOKEN);
    expect(after.body.data.attributes.hold).toBe(false);
  });
});
