import { describe, expect, it } from 'vitest';
import { RPCError } from 'gridcoin-rpc/dist/Errors/RpcError';
import { AuthenticationError } from 'gridcoin-rpc/dist/Errors/Authentication';
import { sendMayHaveCommitted } from '../../../src/lib/sendFailure';
import { TimeoutError } from '../../../src/lib/withTimeout';

const withCode = (code: string) => Object.assign(new Error(code), { code });

describe('sendMayHaveCommitted', () => {
  it.each([
    ['a timeout', new TimeoutError('Gridcoin RPC sendToAddress timed out after 30000ms')],
    ['a connection reset', withCode('ECONNRESET')],
    ['a socket hang up', new Error('socket hang up')],
    ['a send rejection (sendtoaddress)', new RPCError('Error: The transaction was rejected.  This might happen if ...', -4)],
    ['a commit failure (sendmany)', new RPCError('Transaction commit failed', -4)],
  ])('treats %s as possibly committed', (_label, e) => {
    expect(sendMayHaveCommitted(e)).toBe(true);
  });

  it.each([
    ['insufficient funds', new RPCError('Insufficient funds', -6)],
    ['a locked wallet', new RPCError('Error: Please enter the wallet passphrase with walletpassphrase first.', -13)],
    ['rejected credentials', new AuthenticationError()],
    ['a refused connection', withCode('ECONNREFUSED')],
    ['an unknown host', withCode('ENOTFOUND')],
    ['an open breaker', withCode('RPC_BREAKER_OPEN')],
    ['a non-JSON reply', new SyntaxError('Unexpected token \'W\', "Work queue depth exceeded" is not valid JSON')],
  ])('treats %s as never sent', (_label, e) => {
    expect(sendMayHaveCommitted(e)).toBe(false);
  });
});
