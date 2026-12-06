import { StatusCodes, getReasonPhrase } from 'http-status-codes';
import { Request, Response } from 'express';
import yayson, { JsonApiDocument } from 'yayson';
import { Controller } from './BaseController';
import { WalletPresenter } from '../presenters/wallet.presenter';
import { Wallet, WalletStatus } from '../models/Wallet';
import { WalletInput, WalletSchema, WalletData } from './schemas/WalletSchema';
import { ErrorModel } from '../models/Error';
import { WalletsCreatorService } from '../services/wallet/walletCreatorService';
import { WalletCancelService, WalletCancelError } from '../services/wallet/walletCancelService';
import { WalletReleaseService, WalletReleaseError } from '../services/wallet/walletReleaseService';
import { WalletsService } from '../services/wallet/walletsService';
import { hashToken, tokenMatches } from '../lib/walletToken';
import { config } from '../config';

const { Store } = yayson();

export class WalletController extends Controller {
  constructor(
    req: Request,
    res: Response,
    private walletCreatorService = WalletsCreatorService,
  ) {
    super(req, res);
    this.presenter = WalletPresenter;
    this.model = new Wallet();
    this.init();
  }

  /**
   * Renders a pre-authenticated wallet. The auth middleware already
   * loaded the wallet by address and verified the token, so we just
   * serialize it here — no second DB fetch, no 404 branch.
   *
   * For `confirming` wallets only, also resolve the live
   * confirmation depth of the indexed deposits so the integrator can
   * render "N of M confirmations". Skipped in any other status —
   * confirmation depth has no meaning for `new` (no funds yet) or
   * `funded`/later (already past threshold).
   */
  public async renderWallet(wallet: Wallet): Promise<void> {
    if (wallet.status === WalletStatus.confirming && wallet.id !== undefined) {
      // confirmations / confirmationsRequired are documented as a
      // pair — only surface them together. If getMinConfirmations
      // returns null (nothing indexed yet, or every getTransaction
      // RPC failed), the integrator falls back to the generic
      // "awaiting confirmations" copy rather than rendering a
      // misleading "? of 3" banner.
      const depth = await WalletsService.getMinConfirmations(wallet.id);
      if (depth !== null) {
        wallet.confirmations = depth;
        wallet.confirmationsRequired = config.MIN_CONFIRMATIONS;
      }
    }
    this.res
      .status(StatusCodes.OK)
      .send(this.render<Wallet>(wallet));
  }

  public async cancelByAddress(wallet: Wallet): Promise<void> {
    try {
      await WalletCancelService.cancelWallet(wallet);
      this.res.status(StatusCodes.NO_CONTENT).send();
    } catch (e) {
      if (e instanceof WalletCancelError) {
        this.res
          .status(StatusCodes.CONFLICT)
          .send({
            errors: [
              new ErrorModel(
                StatusCodes.CONFLICT,
                e.message,
              ),
            ],
          });
        return;
      }
      this.res
        .status(StatusCodes.INTERNAL_SERVER_ERROR)
        .send({
          errors: [
            new ErrorModel(
              StatusCodes.INTERNAL_SERVER_ERROR,
              getReasonPhrase(StatusCodes.INTERNAL_SERVER_ERROR),
            ),
          ],
        });
    }
  }

  public async releaseByAddress(wallet: Wallet): Promise<void> {
    try {
      await WalletReleaseService.releaseWallet(wallet);
      this.res.status(StatusCodes.NO_CONTENT).send();
    } catch (e) {
      const status = e instanceof WalletReleaseError
        ? StatusCodes.CONFLICT
        : StatusCodes.INTERNAL_SERVER_ERROR;
      this.res
        .status(status)
        .send({
          errors: [
            new ErrorModel(
              status,
              e instanceof WalletReleaseError ? e.message : getReasonPhrase(status),
            ),
          ],
        });
    }
  }

  // A hold parks a buyer's money in this instance's hot wallet, so it
  // is only for callers the operator gave HOLD_KEY to. No key
  // configured means no holds at all.
  private holdAllowed(): boolean {
    const header = this.req.headers['x-hold-key'];
    const key = Array.isArray(header) ? header[0] : header;
    // Read the raw env string first: the config loader turns an
    // all-digit key into a number and rounds a long one.
    const configured = process.env.HOLD_KEY ?? (
      config.HOLD_KEY === undefined ? '' : String(config.HOLD_KEY)
    );
    if (!configured || !key) return false;
    return tokenMatches(key, hashToken(configured));
  }

  public async createWallet(input: WalletInput): Promise<void> {
    let data: WalletData;

    try {
      // A create payload has no id, which sync() refuses, so build()
      // reads it without storing. The resource type stays off the
      // model; the schema still checks it, so it comes from the document.
      data = {
        ...Store.build(input as unknown as JsonApiDocument),
        type: input.data?.type,
      } as unknown as WalletData;
      const result = WalletSchema.validate(data);
      if (result.error && result.error.details) {
        throw new Error(result.error.details[0].message);
      }
    } catch (_e: unknown) {
      const message = _e instanceof Error ? _e.message : undefined;
      this.res
        .status(StatusCodes.BAD_REQUEST)
        .send({
          errors: [
            new ErrorModel(
              StatusCodes.BAD_REQUEST,
              message || getReasonPhrase(StatusCodes.BAD_REQUEST),
            ),
          ],
        });
      return;
    }

    if (data.hold && !this.holdAllowed()) {
      this.res
        .status(StatusCodes.FORBIDDEN)
        .send({
          errors: [
            new ErrorModel(
              StatusCodes.FORBIDDEN,
              'Held wallets are not available to this caller',
            ),
          ],
        });
      return;
    }

    const result = await this.walletCreatorService.createWallet(
      Number(data.amountRequired),
      data.recipient,
      data.mode,
      data.lifespanSeconds,
      data.webhookUrl,
      data.hold,
    );

    this.res
      .status(StatusCodes.CREATED)
      .send(this.render<Wallet>(result));
  }
}
