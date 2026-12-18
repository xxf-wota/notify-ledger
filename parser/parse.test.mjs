import assert from "node:assert";
import { readFileSync } from "node:fs";
import { parseBatch, parseNotification } from "./parse.mjs";

const items = JSON.parse(
  readFileSync(new URL("../examples/notifications.json", import.meta.url))
);
const { entries, unparsed } = parseBatch(items);

// a1 (WeChat ¥16) + a3 (CMB SMS, same payment) merge into one bank entry;
// the SMS balance 1,234.56 must not become the amount.
assert.equal(entries.length, 5);
assert.equal(unparsed.length, 0);
const merged = entries.find((e) => e.amount === 16);
assert.equal(merged.channel, "bank");
assert.equal(entries.find((e) => e.amount === 12.5).channel, "alipay");
assert.equal(entries.find((e) => e.amount === 30).direction, "expense");
assert.equal(entries.find((e) => e.amount === 1906.85).direction, "income");
assert.equal(entries.find((e) => e.amount === 100).direction, "income");

// Summaries are not transactions; unparseable text is reported, not invented.
assert.equal(
  parseNotification({ id: "x", app: "支付宝", title: "账单", text: "本月账单已生成，汇总支出¥500", received_at: "2026-12-14T12:00:00+08:00" }),
  null
);

console.log("all parser tests passed");
