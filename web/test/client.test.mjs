// Unit tests for the mock contract client. Run from web/: node --test test/client.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ACCOUNTS, USD, U64_MAX, createMockClient } from "../mock-client.js";

const { alice, bob, carol } = ACCOUNTS;
const A = 4_000n * USD;

test("split payments: 3 x 4,000 under a 10,000 limit shows the auditor 0, 0, then 12,000", () => {
  const c = createMockClient();
  const seen = [];
  for (let i = 0; i < 3; i++) {
    c.transfer(alice.address, carol.address, A);
    seen.push(c.auditorView(alice.address).view);
  }
  assert.deepEqual(seen, [0n, 0n, 12_000n * USD]);
  assert.equal(c.payerView(alice.address).total, 12_000n * USD);
});

test("exactly at the limit: auditor view is 0", () => {
  const c = createMockClient();
  c.transfer(alice.address, carol.address, 10_000n * USD);
  assert.equal(c.auditorView(alice.address).view, 0n);
  assert.equal(c.auditorView(alice.address).disclosed, false);
});

test("public ledger carries no amounts", () => {
  const c = createMockClient();
  c.transfer(alice.address, carol.address, A);
  c.mint(alice.address, A);
  for (const row of c.publicLedger()) {
    assert.equal("amount" in row, false);
    assert.equal("moved" in row, false);
  }
  assert.equal(c.publicLedger().length, 2);
});

test("mints, burns and self-transfers are not counted", () => {
  const c = createMockClient();
  assert.equal(c.mint(alice.address, A).counted, false);
  assert.equal(c.burn(alice.address, A).counted, false);
  assert.equal(c.transfer(alice.address, alice.address, A).counted, false);
  assert.equal(c.payerView(alice.address).hasBucket, false);
  assert.equal(c.payerView(alice.address).total, 0n);
  assert.equal(c.auditorView(alice.address).countedPayments, 0);
  // A real payment afterwards is counted, so the check above is not vacuous.
  assert.equal(c.transfer(alice.address, carol.address, A).counted, true);
  assert.equal(c.payerView(alice.address).total, A);
});

test("a direct transfer to the payee is counted, and only the amount moved", () => {
  const c = createMockClient();
  c.transfer(alice.address, carol.address, 2_000_000n * USD); // more than Alice holds
  assert.equal(c.payerView(alice.address).total, 0n);
  assert.equal(c.balanceOf(carol.address), 0n);
  c.transfer(alice.address, carol.address, A);
  assert.equal(c.payerView(alice.address).total, A);
  assert.equal(c.balanceOf(carol.address), A);
});

test("two senders have independent buckets", () => {
  const c = createMockClient();
  for (let i = 0; i < 3; i++) c.transfer(alice.address, carol.address, A);
  c.transfer(bob.address, carol.address, 9_000n * USD);
  assert.equal(c.auditorView(bob.address).view, 0n);
  assert.equal(c.auditorView(alice.address).view, 12_000n * USD);
});

test("an earlier day stays readable after a payment on a later day", () => {
  const c = createMockClient();
  for (let i = 0; i < 3; i++) c.transfer(alice.address, carol.address, A);
  const first = c.currentDay();
  const second = c.advanceDay();
  assert.equal(c.auditorView(alice.address, second).view, 0n);
  c.transfer(alice.address, carol.address, 1_000n * USD);
  assert.equal(c.payerView(alice.address, second).total, 1_000n * USD);
  assert.equal(c.auditorView(alice.address, first).view, 12_000n * USD);
  assert.equal(c.payerView(alice.address, first).total, 12_000n * USD);
});

test("the running total saturates at uint64 max instead of wrapping to 0", () => {
  const c = createMockClient();
  const big = 2n ** 63n;
  c.mint(alice.address, big);
  c.transfer(alice.address, carol.address, big);
  c.transfer(carol.address, alice.address, big); // refund, counted for Carol
  c.transfer(alice.address, carol.address, big);
  assert.equal(c.payerView(alice.address).total, U64_MAX);
  assert.equal(c.auditorView(alice.address).view, U64_MAX);
  assert.equal(c.payerView(alice.address).saturated, true);
});

test("subscribers hear about every change", () => {
  const c = createMockClient();
  let n = 0;
  const off = c.subscribe(() => n++);
  c.transfer(alice.address, carol.address, A);
  c.advanceDay();
  off();
  c.mint(alice.address, A);
  assert.equal(n, 2);
});

test("the HCU figures shown on the page match contracts/scripts/hcu-results.json", () => {
  const hcu = JSON.parse(readFileSync(new URL("../../contracts/scripts/hcu-results.json", import.meta.url), "utf8"));
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const max = hcu.maxTransactionHCU;
  assert.equal(max, Math.max(...hcu.payments.map((p) => p.transactionHCU)));
  assert.ok(html.includes(max.toLocaleString("en-US") + " HCU"), "max HCU on page");
  const pct = ((max / hcu.limits.transactionHCU) * 100).toFixed(2);
  assert.ok(html.includes(pct + "%"), "percent on page");
  assert.ok(html.includes(hcu.limits.transactionHCU.toLocaleString("en-US")), "tx limit on page");
  assert.ok(html.includes(hcu.maxDepthHCU.toLocaleString("en-US") + " of "), "depth on page");
  assert.equal(BigInt(hcu.dailyLimitUnits), 10_000n * USD);
});
