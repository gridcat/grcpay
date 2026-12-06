import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { RPCError } from 'gridcoin-rpc/dist/Errors/RpcError';
import { WalletExpiredProcessorServiceClass } from '../../../src/services/wallet/walletExpiredProcessorService';
import { WalletLatePaymentProcessorServiceClass } from '../../../src/services/wallet/walletLatePaymentProcessorService';
import { WalletsService } from '../../../src/services/wallet/walletsService';
import { WalletStatus } from '../../../src/models/Wallet';
import { createMockRpc } from '../../helpers/mocks';
import { db } from '../../../src/lib/db';
import { config } from '../../../src/config';
import { setupTestDb, truncateAll, insertWallet } from '../../helpers/db';

const mockEmit = vi.hoisted(() => vi.fn());
vi.mock('../../../src/lib/event', () => ({
  getEventEmitter: () => ({ emit: mockEmit, on: vi.fn() }),
}));

const WALLET_ADDR = 'Sexpired_addr_234567890abcdefghijk';
const SENDER_A = 'SsenderA_addr_34567890abcdefghijk';
const SENDER_B = 'SsenderB_addr_34567890abcdefghijk';

type MockRpc = ReturnType<typeof createMockRpc>;

// LIVE balance the daemon reports. minconf===0 → 0-conf total (incl.
// mempool); anything else → the confirmed figure the refund gate uses.
function wireBalance(mockRpc: MockRpc, confirmedGrc: number, totalGrc = confirmedGrc) {
  mockRpc.getReceivedByAddress.mockImplementation(
    async (_addr: string, minconf?: number) => (minconf === 0 ? totalGrc : confirmedGrc),
  );
}

function wireSingleSender(
  mockRpc: MockRpc,
  walletAddr: string,
  senderAddr: string,
  grcAmount: number,
  time = 1000,
) {
  mockRpc.listTransactions.mockResolvedValue([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    { category: 'receive', address: walletAddr, txid: 'incoming_tx', amount: grcAmount, time } as any,
  ]);
  mockRpc.getRawTransaction.mockImplementation(async (txid: string) => {
    if (txid === 'incoming_tx') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return { vin: [{ txid: 'input_tx', vout: 0 }], vout: [] } as any;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { vin: [], vout: [{ scriptPubKey: { addresses: [senderAddr] } }] } as any;
  });
}

function wireTwoSenders(
  mockRpc: MockRpc,
  walletAddr: string,
  a: { sender: string; amount: number; time: number },
  b: { sender: string; amount: number; time: number },
) {
  mockRpc.listTransactions.mockResolvedValue([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    { category: 'receive', address: walletAddr, txid: 'tx_a', amount: a.amount, time: a.time } as any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    { category: 'receive', address: walletAddr, txid: 'tx_b', amount: b.amount, time: b.time } as any,
  ]);
  mockRpc.getRawTransaction.mockImplementation(async (txid: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (txid === 'tx_a') return { vin: [{ txid: 'input_a', vout: 0 }], vout: [] } as any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (txid === 'tx_b') return { vin: [{ txid: 'input_b', vout: 0 }], vout: [] } as any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (txid === 'input_a') return { vin: [], vout: [{ scriptPubKey: { addresses: [a.sender] } }] } as any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (txid === 'input_b') return { vin: [], vout: [{ scriptPubKey: { addresses: [b.sender] } }] } as any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { vin: [], vout: [] } as any;
  });
}

async function readWallet(id: bigint) {
  return db.selectFrom('wallets').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
}

const HOUR_AGO = new Date(Date.now() - 3_600_000).toISOString();

describe('WalletExpiredProcessorService', () => {
  let service: WalletExpiredProcessorServiceClass;
  let mockRpc: MockRpc;

  beforeAll(setupTestDb);
  beforeEach(async () => {
    vi.clearAllMocks();
    await truncateAll();
    mockRpc = createMockRpc();
    service = new WalletExpiredProcessorServiceClass(mockRpc as never);
  });

  describe('genuinely empty', () => {
    it('marks an expired wallet with zero live balance as norefund', async () => {
      // createMockRpc defaults getReceivedByAddress → 0 for all depths.
      const row = await insertWallet({
        address: 'Sempty_addr_4567890abcdefghijklmnop',
        status: WalletStatus.expired,
        amount_recieved: BigInt(0),
      });

      await service.processExpired();

      expect((await readWallet(row.id)).status).toBe(WalletStatus.norefund);
      expect(mockEmit).toHaveBeenCalledWith('log', expect.objectContaining({
        action: 'status',
        oldStatus: WalletStatus.expired,
        newStatus: WalletStatus.norefund,
      }));
      expect(mockRpc.sendToAddress).not.toHaveBeenCalled();
    });
  });

  describe('cancel-with-funds race', () => {
    it('refunds even when cached amount_recieved is 0 but live confirmed balance exists', async () => {
      // Seller cancelled while the customer tx was still unconfirmed,
      // so amount_recieved froze at 0. It has since confirmed.
      const row = await insertWallet({
        address: WALLET_ADDR,
        status: WalletStatus.expired,
        amount_recieved: BigInt(0),
      });
      wireBalance(mockRpc, 5);
      wireSingleSender(mockRpc, WALLET_ADDR, SENDER_A, 5);
      mockRpc.sendToAddress.mockResolvedValue('refund_txid_123');

      await service.processExpired();

      expect(mockRpc.sendToAddress).toHaveBeenCalledWith(SENDER_A, expect.any(Number));
      const after = await readWallet(row.id);
      expect(after.status).toBe(WalletStatus.refunded);
      expect(after.tx_out).toBe('refund_txid_123');
      expect(after.refund_amount).toBe(BigInt(499_900_000));
      expect(after.refund_attempts).toBe(BigInt(0));
      expect(after.amount_recieved).toBe(BigInt(500_000_000));
      expect(after.expired_refund_received).toBe(after.amount_recieved);

      const lateSweep = new WalletLatePaymentProcessorServiceClass(mockRpc as never);
      await lateSweep.processLatePayments();
      expect(mockRpc.sendToAddress).toHaveBeenCalledTimes(1);

      wireBalance(mockRpc, 7);
      wireTwoSenders(mockRpc, WALLET_ADDR,
        { sender: SENDER_A, amount: 5, time: 1000 },
        { sender: SENDER_B, amount: 2, time: 2000 });
      await lateSweep.processLatePayments();
      await lateSweep.processLatePayments();
      expect(mockRpc.sendToAddress).toHaveBeenCalledTimes(2);
      expect(mockRpc.sendToAddress).toHaveBeenLastCalledWith(SENDER_B, 1.999);
      expect((await readWallet(row.id)).amount_recieved).toBe(BigInt(700_000_000));
    });

    it('does NOT terminalize while the inbound payment is still unconfirmed', async () => {
      const row = await insertWallet({
        address: WALLET_ADDR,
        status: WalletStatus.expired,
        amount_recieved: BigInt(0),
      });
      // 0-conf shows 5 GRC inbound, but nothing confirmed yet.
      wireBalance(mockRpc, 0, 5);

      await service.processExpired();

      const after = await readWallet(row.id);
      expect(after.status).toBe(WalletStatus.expired); // still waiting
      expect(after.refund_attempts).toBe(BigInt(0)); // not counted as a failure
      expect(mockRpc.sendToAddress).not.toHaveBeenCalled();
    });
  });

  describe('transient sender-lookup miss → retry, not terminal error', () => {
    it('defers (stays expired, bumps attempts) on the first miss instead of erroring', async () => {
      const row = await insertWallet({
        address: WALLET_ADDR,
        status: WalletStatus.expired,
      });
      wireBalance(mockRpc, 5);
      mockRpc.listTransactions.mockResolvedValue([]); // no senders resolvable yet

      await service.processExpired();

      const after = await readWallet(row.id);
      expect(after.status).toBe(WalletStatus.expired);
      expect(after.refund_attempts).toBe(BigInt(1));
      expect(mockRpc.sendToAddress).not.toHaveBeenCalled();
    });

    it('terminalizes to error only once the retry budget is exhausted', async () => {
      const row = await insertWallet({
        address: WALLET_ADDR,
        status: WalletStatus.expired,
        refund_attempts: config.MAX_REFUND_ATTEMPTS - 1,
        updated_at: HOUR_AGO, // backoff window long elapsed
      });
      wireBalance(mockRpc, 5);
      mockRpc.listTransactions.mockResolvedValue([]);

      await service.processExpired();

      expect((await readWallet(row.id)).status).toBe(WalletStatus.error);
    });

    it('respects the backoff window between retries', async () => {
      const row = await insertWallet({
        address: WALLET_ADDR,
        status: WalletStatus.expired,
        refund_attempts: 1,
        updated_at: new Date().toISOString(), // just updated → backoff not elapsed
      });
      wireBalance(mockRpc, 5);
      wireSingleSender(mockRpc, WALLET_ADDR, SENDER_A, 5);

      await service.processExpired();

      const after = await readWallet(row.id);
      expect(after.status).toBe(WalletStatus.expired);
      expect(after.refund_attempts).toBe(BigInt(1)); // untouched this tick
      expect(mockRpc.sendToAddress).not.toHaveBeenCalled();
    });
  });

  describe('refund mechanics', () => {
    it('defers before broadcasting when the sender total exceeds live receipts', async () => {
      const row = await insertWallet({ address: WALLET_ADDR, status: WalletStatus.expired });
      wireBalance(mockRpc, 5);
      wireSingleSender(mockRpc, WALLET_ADDR, SENDER_A, 6);

      await service.processExpired();

      expect(mockRpc.sendToAddress).not.toHaveBeenCalled();
      const after = await readWallet(row.id);
      expect(after.status).toBe(WalletStatus.expired);
      expect(after.expired_refund_received).toBeNull();
    });

    it.each(['RPC timeout', 'index lag'])('retries a partial lookup after %s and refunds both senders', async (cause) => {
      const row = await insertWallet({ address: WALLET_ADDR, status: WalletStatus.expired });
      wireBalance(mockRpc, 8);
      wireTwoSenders(mockRpc, WALLET_ADDR,
        { sender: SENDER_A, amount: 5, time: 1000 },
        { sender: SENDER_B, amount: 3, time: 2000 });
      const deposit = {
        wallet_id: row.id, observed_at: HOUR_AGO, time: BigInt(1000), sender_address: null,
      };
      if (cause === 'index lag') {
        await db.insertInto('incoming_txs').values({
          ...deposit, txid: 'tx_a', amount_halford: BigInt(500_000_000),
        }).execute();
      } else {
        mockRpc.getTransaction.mockResolvedValueOnce({ confirmations: config.MIN_CONFIRMATIONS })
          .mockRejectedValueOnce(new Error('RPC timed out'));
      }

      await service.processExpired();
      await service.processExpired(); // backoff window still open
      expect(mockRpc.sendToAddress).not.toHaveBeenCalled();
      expect(await readWallet(row.id)).toMatchObject({
        status: WalletStatus.expired, refund_attempts: BigInt(1), tx_out: null, pending_broadcast: null,
      });

      if (cause === 'index lag') {
        await db.insertInto('incoming_txs').values({
          ...deposit, txid: 'tx_b', amount_halford: BigInt(300_000_000),
        }).execute();
      }
      await db.updateTable('wallets').set({ updated_at: HOUR_AGO }).where('id', '=', row.id).execute();
      await service.processExpired();

      expect(mockRpc.sendToAddress).toHaveBeenCalledTimes(2);
      expect(mockRpc.sendToAddress).toHaveBeenCalledWith(SENDER_A, 4.999);
      expect(mockRpc.sendToAddress).toHaveBeenCalledWith(SENDER_B, 2.999);
      expect(await readWallet(row.id)).toMatchObject({
        status: WalletStatus.refunded, refund_attempts: BigInt(0), expired_refund_received: BigInt(800_000_000),
      });
    });

    it('pays the identified sender once on the final attempt and records the unmatched remainder', async () => {
      const row = await insertWallet({
        address: WALLET_ADDR, status: WalletStatus.expired, lifespan_seconds: 60, created_at: HOUR_AGO,
        refund_attempts: config.MAX_REFUND_ATTEMPTS - 2, updated_at: HOUR_AGO,
      });
      wireBalance(mockRpc, 9);
      wireTwoSenders(mockRpc, WALLET_ADDR,
        { sender: SENDER_A, amount: 6, time: 1000 },
        { sender: WALLET_ADDR, amount: 3, time: 2000 }); // no identifiable external sender

      await service.processExpired();
      expect(mockRpc.sendToAddress).not.toHaveBeenCalled();
      expect((await readWallet(row.id)).refund_attempts).toBe(BigInt(config.MAX_REFUND_ATTEMPTS - 1));
      await db.updateTable('wallets').set({ updated_at: HOUR_AGO }).where('id', '=', row.id).execute();
      await service.processExpired();
      await db.updateTable('wallets').set({ updated_at: HOUR_AGO }).where('id', '=', row.id).execute();
      await WalletsService.expireWallets();
      await service.processExpired();
      await new WalletLatePaymentProcessorServiceClass(mockRpc as never).processLatePayments();

      expect(mockRpc.sendToAddress).toHaveBeenCalledExactlyOnceWith(SENDER_A, 5.999);
      const after = await readWallet(row.id);
      expect(after.status).toBe(WalletStatus.error);
      expect(after.refund_attempts).toBe(BigInt(config.MAX_REFUND_ATTEMPTS));
      expect(after.tx_out).toBe('txid_abc123');
      expect(after.refund_amount).toBe(BigInt(599_900_000));
      expect(after.amount_recieved).toBe(BigInt(900_000_000));
      expect(after.expired_refund_received).toBe(BigInt(600_000_000));
    });

    it('keeps an unmatched balance retryable when the only identified contribution is dust', async () => {
      const row = await insertWallet({ address: WALLET_ADDR, status: WalletStatus.expired });
      wireBalance(mockRpc, 3.0005);
      wireSingleSender(mockRpc, WALLET_ADDR, SENDER_A, 0.0005);

      await service.processExpired();

      expect(mockRpc.sendToAddress).not.toHaveBeenCalled();
      const after = await readWallet(row.id);
      expect(after.status).toBe(WalletStatus.expired);
      expect(after.pending_broadcast).toBeNull();
    });

    it('refunds both outputs to an address when the index retained only one', async () => {
      const row = await insertWallet({ address: WALLET_ADDR, status: WalletStatus.expired });
      await db.insertInto('incoming_txs').values({
        wallet_id: row.id, txid: 'incoming_tx', time: BigInt(1000), observed_at: HOUR_AGO,
        amount_halford: BigInt(300_000_000), sender_address: SENDER_A,
      }).execute();
      wireBalance(mockRpc, 7);
      wireSingleSender(mockRpc, WALLET_ADDR, SENDER_A, 3);
      mockRpc.getTransaction.mockResolvedValue({
        confirmations: config.MIN_CONFIRMATIONS,
        details: [
          { category: 'receive', address: WALLET_ADDR, amount: 3 },
          { category: 'receive', address: WALLET_ADDR, amount: 4 },
          { category: 'receive', address: SENDER_B, amount: 8 },
        ],
      });

      await service.processExpired();

      expect(mockRpc.sendToAddress).toHaveBeenCalledExactlyOnceWith(SENDER_A, 6.999);
      expect((await readWallet(row.id)).status).toBe(WalletStatus.refunded);
    });

    it('refunds the full received amount minus fee to a single sender', async () => {
      const row = await insertWallet({ address: WALLET_ADDR, status: WalletStatus.expired });
      wireBalance(mockRpc, 5);
      wireSingleSender(mockRpc, WALLET_ADDR, SENDER_A, 5);
      mockRpc.sendToAddress.mockResolvedValue('refund_txid_123');

      await service.processExpired();

      expect(mockRpc.sendToAddress.mock.calls[0][1]).toBeCloseTo(4.999, 3);
      const after = await readWallet(row.id);
      expect(after.status).toBe(WalletStatus.refunded);
      expect(after.refund_amount).toBe(BigInt(499_900_000));
    });

    it('refunds each sender their own contribution independently', async () => {
      const row = await insertWallet({ address: WALLET_ADDR, status: WalletStatus.expired });
      wireBalance(mockRpc, 9);
      wireTwoSenders(mockRpc, WALLET_ADDR,
        { sender: SENDER_A, amount: 6, time: 1000 },
        { sender: SENDER_B, amount: 3, time: 2000 });
      mockRpc.sendToAddress
        .mockResolvedValueOnce('refund_a_tx')
        .mockResolvedValueOnce('refund_b_tx');

      await service.processExpired();

      expect(mockRpc.sendToAddress).toHaveBeenCalledTimes(2);
      expect(mockRpc.sendToAddress.mock.calls[0][0]).toBe(SENDER_A);
      expect(mockRpc.sendToAddress.mock.calls[1][0]).toBe(SENDER_B);
      const after = await readWallet(row.id);
      expect(after.status).toBe(WalletStatus.refunded);
      expect(after.tx_out).toBe('refund_a_tx');
      expect(after.refund_amount).toBe(BigInt(899_800_000));
      expect(after.amount_recieved).toBe(BigInt(900_000_000));
    });

    it('marks norefund when the only sender is dust-sized', async () => {
      const row = await insertWallet({ address: WALLET_ADDR, status: WalletStatus.expired });
      wireBalance(mockRpc, 0.0005);
      wireSingleSender(mockRpc, WALLET_ADDR, SENDER_A, 0.0005);

      await service.processExpired();

      expect(mockRpc.sendToAddress).not.toHaveBeenCalled();
      const after = await readWallet(row.id);
      expect(after.status).toBe(WalletStatus.norefund);
      expect(after.amount_recieved).toBe(BigInt(50_000));
    });

    it('defers (retries) when nothing went out because every send failed', async () => {
      const row = await insertWallet({ address: WALLET_ADDR, status: WalletStatus.expired });
      wireBalance(mockRpc, 10);
      wireSingleSender(mockRpc, WALLET_ADDR, SENDER_A, 10);
      mockRpc.sendToAddress.mockRejectedValue(new RPCError('Error: Please enter the wallet passphrase with walletpassphrase first.', -13));

      await service.processExpired();

      const after = await readWallet(row.id);
      expect(after.status).toBe(WalletStatus.expired); // not a terminal error
      expect(after.refund_attempts).toBe(BigInt(1));
    });

    it('keeps the batch marker and does not resend when the reply is lost', async () => {
      const row = await insertWallet({ address: WALLET_ADDR, status: WalletStatus.expired });
      wireBalance(mockRpc, 10);
      wireSingleSender(mockRpc, WALLET_ADDR, SENDER_A, 10);
      mockRpc.sendToAddress.mockRejectedValueOnce(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));

      await service.processExpired();
      await service.processExpired();

      const after = await readWallet(row.id);
      expect(after.status).toBe(WalletStatus.expired);
      expect(after.pending_broadcast).toMatch(/^expired_refund_batch:/);
      expect(mockRpc.sendToAddress).toHaveBeenCalledTimes(1);
    });

    it('parks in error on PARTIAL success (retry would double-pay)', async () => {
      const row = await insertWallet({ address: WALLET_ADDR, status: WalletStatus.expired });
      wireBalance(mockRpc, 9);
      wireTwoSenders(mockRpc, WALLET_ADDR,
        { sender: SENDER_A, amount: 6, time: 1000 },
        { sender: SENDER_B, amount: 3, time: 2000 });
      mockRpc.sendToAddress
        .mockResolvedValueOnce('refund_a_tx')
        .mockRejectedValueOnce(new RPCError('Insufficient funds', -6));

      await service.processExpired();

      const after = await readWallet(row.id);
      expect(after.status).toBe(WalletStatus.error);
      expect(after.tx_out).toBe('refund_a_tx');
      expect(after.refund_amount).toBe(BigInt(599_900_000));
    });
  });

  describe('no work', () => {
    it('does nothing when there are no expired wallets', async () => {
      await service.processExpired();
      expect(mockRpc.sendToAddress).not.toHaveBeenCalled();
      expect(mockRpc.setTXfee).not.toHaveBeenCalled();
    });
  });
});
