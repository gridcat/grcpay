/* eslint-disable max-classes-per-file */
import { Wallet, WalletHold, WalletStatus } from '../../models/Wallet';
import { db, now } from '../../lib/db';
import { config } from '../../config';
import { log } from '../../lib/log';
import { getEventEmitter } from '../../lib/event';
import { DbLogMessage } from '../dbLog/dbLogService';

export class WalletReleaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WalletReleaseError';
  }
}

// Releases a held wallet: hold goes to `released` and the status to `funded`,
// so the funded processor forwards it on its next tick like a wallet
// that was never held. The opposite outcome,
// returning the money to the buyer, is the ordinary cancel (DELETE),
// which accepts `held`.
export class WalletReleaseServiceClass {
  public async releaseWallet(wallet: Wallet): Promise<void> {
    // Give the payout a fresh window. A wallet's lifespan counts from
    // creation and a hold can outlast it. Without this the funded
    // processor would see the deadline already passed, so the first
    // time the hot wallet is short of spendable funds it would move
    // the wallet to `error` instead of waiting for them.
    const elapsedSec = Math.ceil((Date.now() - wallet.createdAt!.getTime()) / 1000);
    const lifespanSec = Math.ceil(elapsedSec + (wallet.lifespanSeconds ?? config.LIFE_SPAN));

    // One guarded UPDATE: a concurrent cancel (→ expired) or a second
    // release leaves 0 rows and loses cleanly.
    //   * `funded` with an active hold is a wallet the funded processor has
    //     not parked yet; releasing it there is the same release, one
    //     tick early.
    //   * The confirmed balance must still cover the invoice: it is
    //     followed during the hold, and a deposit reorged away must not
    //     be paid out of other buyers' money.
    // The status is read again inside the transaction: the caller's copy
    // dates from the request's auth, and the wallet may have been parked
    // since, which decides whether a held → funded event is owed.
    const { result, before } = await db.transaction().execute(async (trx) => {
      const current = await trx
        .selectFrom('wallets')
        .select('status')
        .where('id', '=', BigInt(wallet.id!))
        .executeTakeFirst();
      const updated = await trx
        .updateTable('wallets')
        .set({
          status: WalletStatus.funded,
          // `released`, not `none`: a released wallet is `funded` again
          // and would otherwise look like any cancellable funded wallet.
          hold: WalletHold.released,
          lifespan_seconds: BigInt(lifespanSec),
          updated_at: now(),
        })
        .where('id', '=', BigInt(wallet.id!))
        .where('status', 'in', [WalletStatus.held, WalletStatus.funded])
        .where('hold', '=', WalletHold.held)
        .where('tx_out', 'is', null)
        .where('pending_broadcast', 'is', null)
        .whereRef('amount_recieved', '>=', 'amount_required')
        .executeTakeFirst();
      return { result: updated, before: current?.status };
    });

    if (!result.numUpdatedRows || Number(result.numUpdatedRows) === 0) {
      throw new WalletReleaseError(
        `Wallet ${wallet.address} is not a fully paid held wallet, so there is nothing to release. `
        + 'Re-GET the wallet for the current state.',
      );
    }

    log.info(`Released held wallet ${wallet.address}`);
    if (before === WalletStatus.held) {
      getEventEmitter<DbLogMessage>().emit('log', {
        walletId: wallet.id!,
        action: 'status',
        oldStatus: WalletStatus.held,
        newStatus: WalletStatus.funded,
      });
    }
    getEventEmitter<DbLogMessage>().emit('log', {
      walletId: wallet.id!,
      action: 'hold',
      newStatus: 'released',
    });
  }
}

export const WalletReleaseService = new WalletReleaseServiceClass();
