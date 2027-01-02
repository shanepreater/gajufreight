import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAX_FEE_BPS } from '../lib/platform.js';
import { feeDue } from '../lib/shipment-escrow.js';

// The fee rule is written four times: in the contract, here, in the API and in the dashboard. All four are
// held to contracts/test/fee-cases.json: the API in test_bookings.py, the dashboard in shipment.test.ts.
const read = (path) => readFileSync(new URL(`../../../contracts/${path}`, import.meta.url), 'utf8');
const { cap_bps, cases } = JSON.parse(read('test/fee-cases.json'));

/** The contract's own `fee_due`, run as JavaScript. It's plain whole-number arithmetic, so it reads the same. */
function contractFeeDue() {
  const [, body] = read('src/shipment-escrow.aes')
    .match(/^  function fee_due\(bps : int, min : int, price : int\) : int =\n((?: {4}.*\n)+)/m) ?? [];
  assert.ok(body, 'fee_due has moved or changed its arguments: update this test and fee-cases.json');
  const lines = body.trimEnd().split('\n').map((line) => line.trim().replace(/\/\/.*/, '')
    .replace(/^let /, 'const ')
    .replace(/if \((.+?)\) (\w+) else (\w+)/, '$1 ? $2 : $3')
    .replace(/\b\d+\b/g, '$&n'));
  return new Function('bps', 'min', 'price', [...lines.slice(0, -1), `return ${lines.at(-1)}`].join(';\n'));
}

const contract = contractFeeDue();
for (const { price, fee_bps, min_fee, fee } of cases) {
  test(`the fee on ${price} at ${fee_bps} with a minimum of ${min_fee} is ${fee}`, () => {
    assert.equal(contract(BigInt(fee_bps), BigInt(min_fee), BigInt(price)), BigInt(fee), 'the contract');
    assert.equal(feeDue({ feeBps: fee_bps, minFee: BigInt(min_fee) }, BigInt(price)), BigInt(fee), 'the demo');
  });
}

// Nothing here runs the contract, so check what it passes too: only a live replay would notice.
test('the contract passes its fee rule the terms fixed with the quote, and the price', () => {
  const calls = read('src/shipment-escrow.aes').match(/(?<!function )\bfee_due\(.*?\)/g);
  assert.deepEqual(calls, ['fee_due(f.fee_bps, f.min_fee, t.price)']);
});

test('the limit has one value', () => assert.equal(MAX_FEE_BPS, cap_bps));
