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

// BEGIN AVERAGES_DATA
const ageAverages = [["19歳以下", 121.5, 139.3, 105.1], ["20〜24歳", 280.2, 293.8, 265.4], ["25〜29歳", 425.0, 459.6, 382.7], ["30〜34歳", 461.9, 528.7, 375.6], ["35〜39歳", 502.7, 597.7, 362.3], ["40〜44歳", 531.2, 647.8, 370.1], ["45〜49歳", 549.8, 682.6, 377.0], ["50〜54歳", 567.6, 714.8, 375.5], ["55〜59歳", 573.1, 734.1, 357.1], ["60〜64歳", 481.1, 612.5, 306.8], ["65〜69歳", 374.9, 474.1, 238.0], ["70歳以上", 307.7, 382.3, 209.7]];
const averageCheckedAt = "2026-12-13";
// END AVERAGES_DATA
function readAge() {
  const raw = byId("age").value.trim().replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 65248));
  if (!raw) return null;
  if (!/^\d{1,3}$/.test(raw) || Number(raw) > 120) return NaN;
  return Number(raw);
}
function averageIndex(age) {
  if (age < 20) return 0;
  if (age >= 70) return 11;
  return Math.floor((age - 20) / 5) + 1;
}
function renderAverage(gross, offer) {
  const ageValue = readAge();
  const group = Number(byId("average-group").value);
  const row = ageValue === null || !Number.isFinite(ageValue) ? null : ageAverages[averageIndex(ageValue)];
  const average = row ? row[group] * 10000 : null;
  byId("average-label").textContent = row ? ageValue + "歳の比較基準（" + row[0] + "）" : "あなたの年代の平均年収";
  byId("average-value").textContent = average === null ? "—" : inMan(average) + " 万円";
  byId("average-now").textContent = average === null || gross === null ? "—" : signed(gross - average, inMan) + " 万円";
  byId("average-next").textContent = average === null || offer === null ? "—" : signed(offer - average, inMan) + " 万円";
  byId("average-help").textContent = row ? row[0] + "・" + ["", "男女計", "男性", "女性"][group] + "の平均と比較しています。額面年収を入力すると差額を表示します。" : "上の入力欄に年齢を入れると、その年齢帯の平均が表示されます。";
}
byId("age").addEventListener("input", render);
byId("average-group").addEventListener("change", render);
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
  const ageValue = readAge();
  const ageInvalid = Number.isNaN(ageValue);
  byId("age-error").textContent = ageInvalid ? "年齢は0〜120の整数で入力してください。" : "";
  byId("age").setAttribute("aria-invalid", String(ageInvalid));
  const age = ageValue === null || ageInvalid ? "unknown" : ageValue < 40 ? "under" : ageValue < 65 ? "middle" : "senior";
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
    if (amount === null || less === null || rate === null || ageInvalid) return null;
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
  renderAverage(gross, offer);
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
  byId("age").value = "28";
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

const averageFreshness = byId("average-freshness");
const lastAverageCheck = Date.parse(averageCheckedAt + "T00:00:00+09:00");
if (averageFreshness && (!Number.isFinite(lastAverageCheck) || Date.now() - lastAverageCheck > 45 * 86400000)) {
  averageFreshness.hidden = false;
  averageFreshness.textContent = "データの最終確認から時間が経っています。新しい公表値は出典をご確認ください。";
}
