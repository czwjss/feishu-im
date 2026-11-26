/**
 * Browser-side RPC helper talking to `/api/feishu-im` over DSH's authenticated connection.
 */
export const RPC_ENDPOINT = 'feishu-im';

export async function callRpc(connection, method, payload = {}) {
  if (!connection?.rpc || typeof connection.rpc.call !== 'function') {
    throw new Error('DSH 客户端连接服务不可用');
  }
  const result = await connection.rpc.call('/api', RPC_ENDPOINT, { method, payload }, undefined);
  if (result?.ok === true) {
    return result.value;
  }
  const err = new Error(result?.error?.message || `RPC 调用失败: ${method}`);
  err.code = result?.error?.code ?? 'rpc-failed';
  err.details = result?.error?.details ?? {};
  throw err;
}
