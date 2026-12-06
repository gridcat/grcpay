import { RPCError } from 'gridcoin-rpc/dist/Errors/RpcError';
import { AuthenticationError } from 'gridcoin-rpc/dist/Errors/Authentication';

// The connection was never made, or the breaker refused the call.
const NEVER_SENT_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'RPC_BREAKER_OPEN']);

// The wallet recorded the send but the mempool refused it. Daemons before
// 5.5.2 keep such a transaction, with its inputs spent, and may relay it later.
const COMMIT_REJECTED = /transaction was rejected|transaction commit failed/i;

/**
 * Whether a failed send RPC may still have broadcast its transaction.
 * False only when the error proves nothing went out: any other daemon
 * error reply, rejected credentials, an open breaker, or a connection that
 * was never made. A timeout, a connection reset or an unreadable reply can
 * follow a committed send, so the caller must keep its broadcast marker.
 */
export function sendMayHaveCommitted(e: unknown): boolean {
  if (e instanceof RPCError) return COMMIT_REJECTED.test(e.message);
  if (e instanceof AuthenticationError) return false;
  const code = (e as { code?: unknown } | null)?.code;
  return !(typeof code === 'string' && NEVER_SENT_CODES.has(code));
}
