// Turn raw payment notifications into ledger entries.
// Zero dependencies. Rules below are the ones proven on real notifications
// from WeChat Pay, Alipay, CMB SMS and ICBC app push; extend with care and
// always test against the exact wording your apps actually send.

const BANK_HINTS = [
  "招商银行", "工商银行", "建设银行", "中国银行", "农业银行",
  "交通银行", "邮储银行", "账户支出", "账户收入", "支出人民币", "收入人民币",
];

// Bank messages often carry the account balance in the same text.
// Strip that segment first so the balance is never parsed as the amount.
function stripBalance(text) {
  return text.replace(/(?:账户)?余额[:：]?\s*[¥￥]?\s*[\d,]+\.?\d*\s*元?/g, " ");
}

function findAmount(text) {
  const t = stripBalance(text);
  const patterns = [
    /[¥￥]\s*([\d,]+\.?\d*)/,                              // 已支付¥16.00
    /(?:支出|收入)(?:人民币)?\s*-?\s*([\d,]+\.?\d*)\s*元/, // 支出人民币0.10元
    /账户(?:支出|收入)\s*-?\s*([\d,]+\.?\d*)\s*元/,       // 账户支出 -30元
    /([\d,]+\.?\d*)\s*元(?:的)?(?:支出|收入)/,             // 16.00元的支出 (Alipay, no ¥)
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (m) return Number(m[1].replace(/,/g, ""));
  }
  return null;
}

function findDirection(text) {
  if (/收入|到账|收款|退款|转入/.test(text)) return "income";
  if (/支出|已支付|付款|消费|扣款|转出/.test(text)) return "expense";
  return null;
}

function findChannel(n) {
  const all = `${n.app} ${n.title} ${n.text}`;
  if (BANK_HINTS.some((h) => all.includes(h))) return "bank";
  if (/微信/.test(all)) return "wechat";
  if (/支付宝|交易提醒/.test(all)) return "alipay";
  return "unknown";
}

// Actual funding source, when the notification bothers to say.
// A WeChat payment charged to a bank card is bank money, not WeChat money;
// when it doesn't say, leave it null and fix it at statement reconciliation
// instead of guessing.
function findFundingSource(text) {
  if (/花呗/.test(text)) return "huabei";
  if (/零钱/.test(text)) return "wechat_balance";
  if (/余额宝|支付宝余额/.test(text)) return "alipay_balance";
  if (/银行卡|储蓄卡|信用卡|尾号\d{4}/.test(text)) return "bank_card";
  return null;
}

/** Parse one staged notification. Returns null for non-transactions. */
export function parseNotification(n) {
  const all = `${n.title} ${n.text}`;
  // Summaries mention totals ("汇总支出¥500") and must never become an
  // entry, even though they contain expense wording.
  if (/汇总|日报|账单已生成|月账单/.test(all)) return null;
  // Marketing that mentions money is not a transaction either.
  if (/优惠|立减|红包雨/.test(all) && !/已支付|支出|收入/.test(all)) return null;
  const amount = findAmount(all);
  const direction = findDirection(all);
  if (amount == null || !direction) return null; // report raw, never invent
  return {
    id: n.id,
    amount,
    direction,
    channel: findChannel(n),
    funding_source: findFundingSource(all),
    // Transfers / red packets to people are not everyday spending;
    // keep them tagged so daily totals don't get distorted.
    kind: /红包|转账/.test(all) ? "interpersonal" : "daily",
    received_at: n.received_at,
    raw: { app: n.app, title: n.title, text: n.text },
  };
}

/**
 * The same payment often arrives twice: once from the platform
 * (WeChat/Alipay) and once from the bank. Same amount + direction within
 * 10 minutes, one bank + one platform => one entry, bank channel wins
 * because that is where the money actually moved.
 */
export function dedupe(entries, windowMs = 10 * 60 * 1000) {
  const out = [];
  for (const e of entries) {
    const dup = out.find(
      (o) =>
        o.amount === e.amount &&
        o.direction === e.direction &&
        Math.abs(Date.parse(o.received_at) - Date.parse(e.received_at)) <= windowMs &&
        (o.channel === "bank") !== (e.channel === "bank")
    );
    if (dup) {
      if (e.channel === "bank") Object.assign(dup, e, { merged_from: dup.channel });
      continue;
    }
    out.push({ ...e });
  }
  return out;
}

export function parseBatch(items) {
  const parsed = [];
  const unparsed = [];
  for (const n of items) {
    const e = parseNotification(n);
    if (e) parsed.push(e);
    else unparsed.push(n);
  }
  return { entries: dedupe(parsed), unparsed };
}
