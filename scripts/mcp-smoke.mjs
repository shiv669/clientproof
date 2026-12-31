import assert from 'node:assert/strict';

const base = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '');
const endpoint = `${base}/mcp`;
const key = process.env.MCP_API_KEY || '';
assert.ok(key, 'Set MCP_API_KEY before running this check.');

const denied = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) });
assert.equal(denied.status, 401, 'Requests without a bearer token must be rejected.');

async function call(id, method, params = {}) {
  const response = await fetch(endpoint, { method: 'POST', headers: { authorization: `Bearer ${key}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
  assert.equal(response.status, 200, `${method} returned HTTP ${response.status}.`);
  const body = await response.text();
  const payload = body.split(/\r?\n/).find(line => line.startsWith('data: '))?.slice(6);
  assert.ok(payload, `${method} did not return an MCP message.`);
  return JSON.parse(payload);
}

const init = await call(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'clientproof-smoke', version: '1' } });
assert.equal(init.result?.serverInfo?.name, 'ClientProof');
const listed = await call(2, 'tools/list');
assert.deepEqual(listed.result?.tools?.map(tool => tool.name).sort(), ['create_approval_draft', 'get_approval_request', 'list_approval_requests']);
console.log('MCP auth, initialize and exactly three registered tools passed. Database persistence was not exercised by this check.');
