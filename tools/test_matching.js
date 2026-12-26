// node tools/test_matching.js  — checks the speech-check matching over every month-01 item.
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const src = fs.readFileSync(path.join(root, "app.js"), "utf8");
const a = src.indexOf("  function fold(text) {");
const b = src.indexOf("  function findCroatianVoice(voices) {");
eval(src.slice(a, b));

const d = JSON.parse(fs.readFileSync(path.join(root, "content/month-01.json"), "utf8"));
const items = [...d.phrases.filter((p) => !p.hear), ...d.words];
const noDia = (s) => s.replace(/đ/gi, "dj").replace(/Đ/g, "Dj").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const noPunct = (s) => s.replace(/[.,!?;:]/g, "");
function typo(s) {
  const w = noPunct(s);
  const letters = [...w].map((c, i) => (/[a-zá-ž]/i.test(c) ? i : -1)).filter((i) => i >= 0);
  const i = letters[Math.floor(letters.length / 2)];
  return w.slice(0, i) + (w[i].toLowerCase() === "x" ? "k" : "x") + w.slice(i + 1);
}

const stats = { items: items.length, exact: 0, upper: 0, nodia: 0, punct: 0, typo: 0, accept: 0 };
const fails = [];
let acceptTotal = 0;
for (const it of items) {
  const check = (k, heard) => { if (phraseMatches(heard, it)) stats[k]++; else fails.push(k + ": " + it.id + " " + it.hr + " <= " + heard); };
  check("exact", it.hr);
  check("upper", it.hr.toUpperCase());
  check("nodia", noDia(it.hr));
  check("punct", "  " + noPunct(it.hr).toLowerCase() + "!! ");
  check("typo", typo(it.hr));
  for (const v of it.accept || []) {
    acceptTotal++;
    if (phraseMatches(noDia(v), it)) stats.accept++; else fails.push("accept: " + it.id + " <= " + v);
  }
}

// Obviously wrong: a different, unrelated phrase or word.
const wrong = [
  ["Dobar dan.", "Laku noć."], ["Dobar dan.", "koliko to košta"], ["Hvala lijepa.", "Gdje je WC?"],
  ["Jednu kavu, molim.", "Trebam liječnika."], ["Koliko to košta?", "Doviđenja hvala"],
  ["maslac", "telefon"], ["obitelj", "kišobran"], ["pas", "knjiga"], ["pivo", "sunce"],
  ["Gdje je ljekarna?", "Jedan čaj molim"], ["Dobar dan.", ""], ["sir", "auto"],
  ["Vodu, molim.", "Račun molim prosim"], ["sat", "banana"], ["more", "planina"]
];
const byHr = {};
items.forEach((it) => { byHr[it.hr] = it; });
const wrongAccepted = [];
for (const [target, heard] of wrong) {
  const it = byHr[target];
  if (!it) { wrongAccepted.push("missing target " + target); continue; }
  if (phraseMatches(heard, it)) wrongAccepted.push(target + " <= " + heard);
}

// Cross-talk: how often is another month-01 item accepted for this one?
const cross = [];
for (const it of items) for (const o of items) {
  if (o === it) continue;
  if (phraseMatches(o.hr, it)) cross.push(it.hr + " <= " + o.hr);
}

console.log(JSON.stringify(stats), "accept entries:", acceptTotal);
console.log("failures:", fails.length, fails.join("\n"));
console.log("obviously wrong accepted:", wrongAccepted.length, wrongAccepted.join("; "));
console.log("cross-item accepts:", cross.length);
console.log(cross.join("\n"));
process.exit(fails.length || wrongAccepted.length ? 1 : 0);
