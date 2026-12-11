"use strict";

const byId = id => document.getElementById(id);
const fields = ["gross", "net", "offer", "nowPlus", "nowLess", "nextPlus", "nextLess", "rate"];
let manual = false;
const format = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 4 });
const inMan = yen => format.format(yen / 10000);
const signed = (value, formatter) => (value > 0 ? "+" : value < 0 ? "−" : "") + formatter(Math.abs(value));

function parseAmount(input) {
  const value = input.trim().replace(/[０-９．，]/g, char =>
    String.fromCharCode(char.charCodeAt(0) - 0xfee0));
  if (!value) return { yen: null };
  if (!/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]{1,4})?$/.test(value)) {
    return { yen: null, error: "0以上の数値を入力してください（小数は4桁まで）。" };
  }
  const [whole, fraction = ""] = value.replaceAll(",", "").split(".");
  const yen = Number(whole) * 10000 + Number(fraction.padEnd(4, "0"));
  if (yen > 10000000000) return { yen: null, error: "100億円（1,000,000万円）以下で入力してください。" };
  return { yen };
}

// Integer arithmetic also keeps the half-yen boundary exact at the input limit.
function estimateNet(offer, net, gross) {
  const product = BigInt(offer) * BigInt(net);
  return Number((2n * product + BigInt(gross)) / (2n * BigInt(gross)));
}

let analyticsEnabled = false;
let comparisonCounted = false;
const measurementId = "G-89P0K2XWLD";
const analyticsChoice = byId("analytics-choice");
if (location.origin === "https://tryui27.github.io" && location.pathname.startsWith("/salary-compare/")) {
  analyticsChoice.hidden = false;
}
function gtag() { window.dataLayer.push(arguments); }
byId("analytics-yes").addEventListener("click", () => {
  analyticsChoice.hidden = true;
  if (analyticsEnabled) return;
  analyticsEnabled = true;
  window.dataLayer = window.dataLayer || [];
  gtag("js", new Date());
  gtag("config", measurementId, { allow_google_signals: false, allow_ad_personalization_signals: false });
  const tag = document.createElement("script");
  tag.async = true;
  tag.src = "https://www.googletagmanager.com/gtag/js?id=" + measurementId;
  document.head.appendChild(tag);
});
byId("analytics-no").addEventListener("click", () => { analyticsChoice.hidden = true; });

function render() {
  const values = Object.fromEntries(fields.map(id => [id, parseAmount(byId(id).value)]));
  function optional(id, fallback = 0) {
    return values[id].error ? null : values[id].yen ?? fallback;
  }
  function total(id, extra) {
    const base = values[id].yen;
    const allowance = optional(extra);
    return base === null || allowance === null ? null : base + allowance;
  }
  const gross = total("gross", "nowPlus");
  const offer = total("offer", "nextPlus");
  if (values.rate.yen > 1000000) values.rate.error = "手取り率は0〜100％で入力してください。";
  const rate = optional("rate", 800000);
  const age = byId("age").value;
  const care = age === "middle" ? 8100 : 0;
  const ageNotes = {
    unknown: "未選択では年齢による調整を行いません。",
    under: "介護保険料の加算はありません。",
    middle: "介護保険料の本人負担を額面の約0.81％として反映します。",
    senior: "自治体が決める介護保険料は自動計算の対象外です。支払い後の額を比較する場合は追加の天引きに年額を入力してください。"
  };
  byId("age-note").textContent = ageNotes[age];
  const nowLess = optional("nowLess");
  const nextLess = optional("nextLess");
  function approximate(amount, less) {
    if (amount === null || less === null || rate === null) return null;
    return Math.max(0, estimateNet(amount, Math.max(0, rate - care), 1000000) - less);
  }
  let net = approximate(gross, nowLess);
  if (manual) {
    net = values.net.yen;
    if (gross !== null && net !== null && (net > gross || (nowLess !== null && net + nowLess > gross))) {
      values.net.error = "手取りと追加の天引きの合計が、手当込みの額面を超えています。";
      net = null;
    }
  } else {
    byId("net").value = net === null ? "" : inMan(net);
    values.net.error = "";
  }
  byId("auto").hidden = !manual;
  byId("mode").textContent = manual ? "実額入力" : "自動概算";
  fields.forEach(id => {
    byId(id + "-error").textContent = values[id].error || "";
    byId(id).setAttribute("aria-invalid", String(Boolean(values[id].error)));
  });
  const ready = gross !== null && offer !== null;
  const delta = ready ? offer - gross : null;
  let futureNet = approximate(offer, nextLess);
  if (manual && gross !== 0) {
    futureNet = ready && net !== null && nowLess !== null && nextLess !== null
      ? Math.max(0, estimateNet(offer, net + nowLess, gross) - nextLess) : null;
  }
  const cells = { g0: gross, g1: offer, g2: delta, n0: net, n1: futureNet,
    n2: futureNet === null || net === null ? null : futureNet - net };
  for (const [id, yen] of Object.entries(cells)) {
    byId(id).textContent = yen === null ? "—" : id.endsWith("2") ? signed(yen, inMan) : inMan(yen);
  }
  byId("delta").textContent = ready ? signed(delta, inMan) + " 万円" : "—";
  const monthly = ready ? Math.sign(delta) * Math.round(Math.abs(delta) / 12) : null;
  byId("monthly").textContent = ready ? "月平均の額面差　" + signed(monthly, n => format.format(n)) + " 円"
    : "現在と転職予定先の額面年収を入力してください。";
  byId("announce").textContent = ready ? "額面年収の差 " + byId("delta").textContent : "比較には両方の額面年収が必要です。";
  return ready;
}

fields.forEach(id => byId(id).addEventListener("input", () => {
  if (id === "net") manual = true;
  const compared = render();
  if (compared && analyticsEnabled && !comparisonCounted && (id === "gross" || id === "offer")) {
    comparisonCounted = true;
    gtag("event", "salary_compare");
  }
}));
byId("age").addEventListener("change", render);
byId("auto").addEventListener("click", () => {
  manual = false;
  render();
});
byId("example").addEventListener("click", () => {
  manual = false;
  fields.forEach(id => { byId(id).value = ""; });
  byId("gross").value = "400";
  byId("offer").value = "460";
  byId("age").value = "under";
  render();
  document.querySelector(".results").scrollIntoView({ block: "nearest" });
});
byId("share").addEventListener("click", async () => {
  const status = byId("status");
  const fallback = byId("url");
  status.textContent = "";
  fallback.hidden = true;
  if (!["https:", "http:"].includes(location.protocol)) {
    status.textContent = "公開後にサイトのURLを共有できます。";
    return;
  }
  const url = location.origin + location.pathname;
  try {
    if (navigator.share) {
      await navigator.share({ title: "年収早見表", url });
    } else {
      await navigator.clipboard.writeText(url);
      status.textContent = "URLをコピーしました。";
    }
  } catch (error) {
    if (error.name === "AbortError") return;
    fallback.value = url;
    fallback.hidden = false;
    fallback.select();
    status.textContent = "このURLをコピーしてください。";
  }
});
render();
