import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const legacy = readFileSync(new URL('../supabase/migrations/202612310001_clientproof.sql', import.meta.url), 'utf8');
const expanded = readFileSync(new URL('../supabase/migrations/202612310002_review_access.sql', import.meta.url), 'utf8');
const actions = readFileSync(new URL('../src/app/actions.ts', import.meta.url), 'utf8');

test('existing RPC contracts remain available during expansion', () => {
  for (const name of ['clientproof_publish_request', 'clientproof_decide']) {
    assert.match(legacy, new RegExp(`create or replace function public\\.${name}\\(`));
    assert.doesNotMatch(expanded, new RegExp(`(?:drop|create or replace) function(?: if exists)? public\\.${name}\\(`, 'i'));
  }
});

test('new actions call only secured publication and decision RPCs', () => {
  for (const name of ['clientproof_publish_request_v2', 'clientproof_decide_v2']) {
    assert.match(expanded, new RegExp(`create or replace function public\\.${name}\\(`));
    assert.match(actions, new RegExp(`db\\.rpc\\('${name}'`));
  }
  assert.doesNotMatch(actions, /db\.rpc\('(clientproof_publish_request|clientproof_decide)'/);
});

test('existing published links retain their hash when a code is first issued', () => {
  assert.match(expanded, /review_secondary_token_hash=case when review_revoked_at is null/);
  assert.match(expanded, /review_token_hash=case when review_revoked_at is not null or review_token_hash is null then p_token_hash else review_token_hash end/);
  assert.match(actions, /review_secondary_token_hash\.eq/);
});
