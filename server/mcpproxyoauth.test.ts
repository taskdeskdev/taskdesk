// A remote connector signed in with Claude Code's own login on this computer (mcpOAuth in its credentials, keychainAuth
// in mcpproxy.ts): a refresh token the provider refused for good says to sign in again.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-proxy-oauth-'));
process.env.TASKDESK_DATA = dir;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server'; // the login in ~/.claude/.credentials.json, not the Keychain
const { proxyServer, closeProxies } = await import('./mcpproxy.ts');

let access = 'at-live'; // the provider's valid access and refresh token
let refresh = 'rt-live';
let base = '';
const remote = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    const json = (code: number, j: unknown, h: Record<string, string> = {}) => res.writeHead(code, { 'content-type': 'application/json', ...h }).end(JSON.stringify(j));
    if (req.url?.startsWith('/.well-known/oauth-protected-resource')) return json(200, { resource: `${base}/mcp`, authorization_servers: [base] });
    if (req.url?.startsWith('/.well-known/oauth-authorization-server')) return json(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, response_types_supported: ['code'] });
    if (req.url === '/token') return new URLSearchParams(body).get('refresh_token') === refresh ? json(200, { access_token: access, token_type: 'Bearer', expires_in: 3600 }) : json(400, { error: 'invalid_grant' });
    if (req.url !== '/mcp' || req.method !== 'POST') return void res.writeHead(405).end();
    if (req.headers.authorization !== `Bearer ${access}`) return json(401, { error: 'invalid_token' }, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` });
    const m = JSON.parse(body);
    if (m.id === undefined) return void res.writeHead(202).end();
    if (m.method === 'initialize') return json(200, { jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'demo', version: '1' } } });
    json(200, { jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: `done ${m.params?.name}` }] } });
  });
});
after(() => {
  closeProxies();
  remote.closeAllConnections();
  remote.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const credFile = path.join(dir, '.claude', '.credentials.json');
const signIn = (accessToken: string, refreshToken: string) => {
  fs.mkdirSync(path.dirname(credFile), { recursive: true });
  fs.writeFileSync(credFile, JSON.stringify({ mcpOAuth: { 'demo|abc123': { serverName: 'demo', serverUrl: `${base}/mcp`, accessToken, refreshToken, expiresAt: Date.now() + 3600_000, clientId: 'cid' } } }));
};

test('a refresh token refused for good: the call says to sign in again; after a new sign-in calls work again', async () => {
  await new Promise<void>((r) => remote.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(remote.address() as { port: number }).port}`;
  signIn('at-live', 'rt-old');
  const inst = (proxyServer('demo', { type: 'http', url: `${base}/mcp` } as never) as unknown as { instance: { connect(t: unknown): Promise<void> } }).instance;
  const got: { result?: { content?: { text: string }[] }; error?: { message: string } }[] = [];
  const t = { start: async () => {}, send: async (m: never) => void got.push(m), close: async () => {}, onmessage: undefined as ((m: unknown) => void) | undefined };
  await inst.connect(t);
  const call = async (id: number) => {
    t.onmessage!({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: `t${id}`, arguments: {} } });
    await until(`answer ${id}`, () => got.length >= id, 15_000, { detail: () => JSON.stringify(got) });
  };
  await call(1);
  assert.equal(got[0].result?.content?.[0].text, 'done t1');
  // The access token runs out, and the provider no longer takes the saved refresh token (revoked, or past its lifetime).
  access = 'at-new';
  await call(2);
  assert.match(got[1].error?.message ?? '', /demo needs a new login/);
  signIn('at-expired', 'rt-live'); // signed in again; its access token has run out by now
  await call(3);
  assert.equal(got[2].result?.content?.[0].text, 'done t3');
});
