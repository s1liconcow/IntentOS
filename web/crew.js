// How the department agents work a case. No model is called: each one is a short method that reads what the
// engine found and decides what to try next. What they try is real, and the engine is what says if it held.

const swap = (list, i, v) => list.map((x, n) => (n === i ? v : x));
const usd = (n) => `$${Math.round(n).toLocaleString("en-US")}`;

/** Each takes the case, the engine's last answer and a place to keep notes. Returns { input, note }, or { stop } with why. */
const METHODS = {
  /** Halve the builds until one is left, then try small repairs to the line it changed. */
  hunt(c, o, memo) {
    if (!o.culprit) {
      const at = Math.floor((o.low + o.high) / 2);
      return { input: { ...c, at, repair: null }, note: `Somewhere in builds ${o.low + 1} to ${o.high}. I'll run build ${at}, which splits them in half.` };
    }
    const change = c.changes[o.culprit - 1], line = change.line;
    if (line == null) return { stop: `Build ${o.culprit} broke it, but it changed no line I can repair.` };
    if (!memo.tries) {
      const old = c.changes.slice(0, o.culprit - 1).filter((x) => x.line === line).at(-1)?.text ?? c.lines[line], now = change.text;
      const bump = [...now.matchAll(/\d+/g)].slice(0, 2).map((m) => [`Maybe ${m[0]} is one short`, now.slice(0, m.index) + (Number(m[0]) + 1) + now.slice(m.index + m[0].length)]);
      const turn = [["<=", "<"], [">=", ">"], ["<", "<="], [">", ">="]].filter(([a]) => new RegExp(`${a}(?!=)`).test(now)).slice(0, 1).map(([a, b]) => [`Maybe ${a} should be ${b}`, now.replace(new RegExp(`${a}(?!=)`), b)]);
      memo.tries = [["The plain answer is to put the old line back", old], ...bump, ...turn];
    }
    const next = memo.tries.shift();
    if (!next) return { stop: "None of my repairs passes every test. This needs someone who knows the code." };
    return { input: { ...c, at: null, repair: { line, text: next[1] } }, note: `${next[0]}. Testing that against all ${c.tests.length} tests.` };
  },
  /** Give a build more traffic one step at a time, and only while it's holding up. */
  release(c, o, memo, { repaired }) {
    if (o.verdict === "wait") {
      const minutes = Math.min(30, Math.max(c.minutes + 5, o.more));
      if (minutes === c.minutes) return { stop: "Thirty minutes wasn't enough to be sure, so a person should decide." };
      return { input: { ...c, minutes }, note: `Too few requests to tell. I'll keep it at ${c.share}% for ${minutes} minutes.` };
    }
    if (o.verdict === "stop") {
      if (c.trying + 1 >= c.new.length) return { stop: `${o.build} isn't safe, and there's no newer build to try.` };
      if (!repaired) return { stop: `All traffic is back on ${c.old.id}. ${c.new[c.trying + 1].id} should fix this, but its repair hasn't been signed off in Bug hunt yet. Ask me again when it has.` };
      return { input: { ...c, trying: c.trying + 1, share: 1, minutes: 10 }, note: `Traffic is back on ${c.old.id}. The repair has been signed off, so I'll start ${c.new[c.trying + 1].id} at 1%.` };
    }
    const share = { 1: 10, 10: 50 }[c.share];
    return { input: { ...c, share, minutes: 5 }, note: `It held at ${c.share}%. Going to ${share}%.` };
  },
  /** Ask whoever would mind least to move something. */
  planner(c, o) {
    const choices = (o.fixes.length ? o.fixes : o.helps).toSorted((a, b) => b.places - a.places || a.mind - b.mind), f = choices[0];
    if (!f) return { stop: "Nothing anyone could move would make this fit. It needs another day or another interviewer." };
    return { input: { ...c, moved: [...c.moved, [f.person, f.slot]] }, move: f, note: `${o.fixes.length > 1 ? `${o.fixes.length} different moves would fix it. The one they'd mind least is` : o.fixes.length ? "One move would fix it:" : "No single move fixes it, but this one helps:"} {name}'s ${f.what.replace(/^[A-Z](?=[a-z])/, (x) => x.toLowerCase())} on ${c.days[Math.floor(f.slot / c.hours.length)]} at ${c.hours[f.slot % c.hours.length]}.` };
  },
  /** Fix the worst problem with the smallest change, and pay for it from whoever has room. */
  pay(c, o, memo) {
    memo.n = (memo.n ?? 0) + 1;
    if (memo.n > 14) return { stop: "I keep solving one problem by making another. The pool is too small for this." };
    const f = ["under", "over", "gap", "order", "pool"].map((k) => o.findings.find((x) => x.kind === k)).find(Boolean), set = (i, r) => ({ ...c, raises: swap(c.raises, i, Math.max(0, Math.min(3000, r))) });
    const up = (i, dollars) => c.raises[i] + Math.ceil((dollars / c.people[i].salary) * 10_000), name = (i) => c.people[i].name;
    if (f.kind === "under") return { input: set(f.who[0], up(f.who[0], f.by)), note: `${name(f.who[0])} has to reach the bottom of the band.` };
    if (f.kind === "over") return { input: set(f.who[0], up(f.who[0], -f.by) - 1), note: `${name(f.who[0])} can't go above the band.` };
    if (f.kind === "gap") {
      // Take a little from the higher one first. If that's not enough, the lower one goes up.
      const [hi, lo] = f.who, spare = c.raises[hi] - 200;
      if (spare > 0 && !memo[`cut${hi}`]) { memo[`cut${hi}`] = true; return { input: set(hi, 200), note: `${name(hi)} is already well ahead of ${name(lo)}, so a smaller raise there closes some of the gap.` }; }
      return { input: set(lo, up(lo, f.by)), note: `${name(lo)} does the same job as ${name(hi)}, and as well. Raising ${name(lo)} to match.` };
    }
    if (f.kind === "order") return { input: set(f.who[1], c.raises[f.who[0]]), note: `${name(f.who[1])} is rated higher, so the raise shouldn't be smaller.` };
    // Over the pool: trim the largest raise that isn't holding a gap closed.
    const need = new Set(memo.held ?? []), order = c.raises.map((r, i) => [r, i]).filter(([r, i]) => r > 150 && !need.has(i)).sort((a, b) => c.people[a[1]].rating - c.people[b[1]].rating || b[0] - a[0]);
    if (!order.length) return { stop: `This can't be made fair for ${usd(c.pool)}. It needs ${usd(f.by)} more.` };
    memo.held = [...need, order[0][1]];
    const i = order[0][1], cut = Math.min(c.raises[i] - 150, Math.ceil((f.by / c.people[i].salary) * 10_000));
    return { input: set(i, c.raises[i] - cut), note: `That's over the pool, so ${name(i)}'s raise gives up ${(cut / 100).toFixed(1)} points.` };
  },
  /** Swap each claim for one we can prove, one kind at a time. */
  copy(c, o) {
    const kinds = { number: "Swapping the figures nobody can back up for ones with a source.", name: "Taking out a customer who hasn't agreed to be named.", promise: "Toning down the promises we can't keep.", long: "Cutting the sentence that runs on." };
    const kind = Object.keys(kinds).find((k) => o.findings.some((f) => f.kind === k && (f.fix || k === "long")));
    if (!kind) return { stop: o.findings[0]?.kind === "length" ? "Every claim holds, but it's still too long. Someone should choose what to lose." : "There's a claim here I can't back up, and I have nothing to put in its place." };
    let text = c.text;
    for (const f of o.findings.filter((x) => x.kind === kind).toReversed()) {
      let to = f.fix;
      if (kind === "long") {
        const words = f.says.split(" "), stop = words.findIndex((w, i) => i >= 10 && w.endsWith(","));
        to = (stop < 0 ? words.slice(0, 22) : words.slice(0, stop + 1)).join(" ").replace(/,$/, "");
      } else if (/^[A-Z]/.test(f.says) && f.kind === "promise") to = to[0].toUpperCase() + to.slice(1);
      text = text.slice(0, f.from) + to + text.slice(f.to);
    }
    return { input: { ...c, text }, note: kinds[kind] };
  },
  /** Move money to wherever the next dollar brings most, a step at a time. */
  mix(c, o) {
    const left = c.total - o.spent, over = c.plan.findIndex((p, i) => p > o.channels[i].limit);
    if (over >= 0) return { input: { ...c, plan: swap(c.plan, over, o.channels[over].limit) }, note: `We have no evidence past ${usd(o.channels[over].limit)} on ${c.channels[over].name}, so I'll stop there.` };
    if (left) {
      const i = o.best.map((b, n) => [b - c.plan[n], n]).sort((a, b) => (left > 0 ? b[0] - a[0] : a[0] - b[0]))[0][1];
      return { input: { ...c, plan: swap(c.plan, i, Math.max(0, c.plan[i] + left)) }, note: `${usd(Math.abs(left))} ${left > 0 ? "isn't spoken for. It goes to" : "too much. It comes from"} ${c.channels[i].name}.` };
    }
    if (!o.shift) return { stop: "I can't find a better split." };
    const [from, to, gain] = o.shift, plan = [...c.plan];
    plan[from] -= o.step;
    plan[to] += o.step;
    return { input: { ...c, plan }, note: `Another lead costs ${usd(o.channels[from].next)} from ${c.channels[from].name} and ${usd(o.channels[to].next)} from ${c.channels[to].name}. Moving ${usd(o.step)} should bring ${gain} more.` };
  },
  /** Look at one leftover at a time, and offer the explanation its numbers suggest. */
  matching(c, o, memo) {
    memo.seen ??= new Set();
    const line = (id) => c.bank.find((e) => e.id === id) ?? c.books.find((e) => e.id === id), word = (s) => s.toLowerCase().match(/[a-z]{4,}/g) ?? [], alike = (a, b) => word(a.text).some((w) => word(b.text).includes(w));
    const digits = (n) => [...String(Math.abs(n))].sort().join(""), claims = c.claims.filter((x) => ![...x.bank, ...x.books].some((id) => o.left.bank.includes(id) || o.left.books.includes(id)));
    const offer = (kind, bank, books, note) => ({ input: { ...c, claims: [...claims, { kind, bank, books }] }, note });
    for (const id of o.left.bank) {
      if (memo.seen.has(id)) continue;
      memo.seen.add(id);
      const b = line(id), k = o.left.books.map(line).find((e) => alike(e, b) && Math.sign(e.cents) === Math.sign(b.cents));
      const off = k && Math.abs(b.cents - k.cents) / 100;
      if (k && digits(k.cents) === digits(b.cents)) return offer("typo", [id], [k.id], `${b.text} is off by $${off.toFixed(2)}, which divides by 9. Two digits were swapped when it was typed in.`);
      if (k && b.cents < k.cents) return offer("fee", [id], [k.id], `${b.text} came in $${off.toFixed(2)} short. Banks on the way take a fee like that.`);
      if (/fee|charge/i.test(b.text)) return offer("charge", [id], [], `${b.text} is the bank's own charge. It was never in the books.`);
      if (c.bank.some((e) => e.id !== id && e.cents === b.cents && alike(e, b))) return offer("twice", [id], [], `We've paid ${b.text} twice. The second one should come back to us.`);
    }
    const late = o.left.books.find((id) => !memo.seen.has(id) && c.close - line(id).day <= 4);
    if (late) { memo.seen.add(late); return offer("later", [], [late], `${line(late).text} was booked on the ${line(late).day}th. It should reach the bank in the new month.`); }
    return { stop: `I can't explain ${o.left.bank.length + o.left.books.length} of these. Someone should ring the bank.` };
  },
  /** Try the options from cheapest to dearest, and keep only the ones that help. */
  cash(c, o, memo) {
    memo.tried ??= new Set(c.pulled);
    if (memo.last != null && memo.risk - o.risk < 100) {
      const i = memo.last;
      memo.last = null;
      return { input: { ...c, pulled: c.pulled.filter((x) => x !== i) }, note: `"${c.levers[i].says}" barely helps, so I've taken it back out.` };
    }
    const next = c.levers.map((l, i) => [l.cost, i]).filter(([, i]) => !memo.tried.has(i)).sort((a, b) => a[0] - b[0])[0];
    if (!next) return { stop: "I've tried every option on the list, and the risk is still too high." };
    const i = next[1];
    memo.tried.add(i);
    Object.assign(memo, { last: i, risk: o.risk });
    return { input: { ...c, pulled: [...c.pulled, i] }, note: `${c.levers[i].says}? ${c.levers[i].cost ? `It costs ${usd(c.levers[i].cost)}.` : "It costs nothing."}` };
  },
  /** Trade, don't give away: ask for something before taking anything off. */
  quote(c, o, memo) {
    memo.n = (memo.n ?? 0) + 1;
    if (memo.n > 9) return { stop: "I can't get under their budget and keep enough. Someone has to choose which matters more." };
    const has = (k) => o.findings.some((f) => f.kind === k), off = c.without.find((n) => c.items[n].must);
    if (off != null) return { input: { ...c, without: c.without.filter((n) => n !== off) }, note: `They won't sign without ${c.items[off].name}, so it goes back in.` };
    if (has("unearned")) return { input: { ...c, extra: o.earned }, note: c.extra > 500 && !o.earned ? "They asked for a discount and offered nothing for it. Taking it off." : `Keeping the extra discount to the ${o.earned / 100}% they've earned.` };
    const spare = c.items.map((i, n) => [i.cost / i.price, n]).filter(([, n]) => !c.without.includes(n) && !c.items[n].must).sort((a, b) => b[0] - a[0])[0];
    if (has("margin") && spare) return { input: { ...c, without: [...c.without, spare[1]] }, note: `${c.items[spare[1]].name} costs us ${Math.round(spare[0] * 100)} cents of every dollar, and they don't need it. Leaving it out.` };
    if (!c.advance) return { input: { ...c, advance: true }, note: "Would they pay the year in advance? That's worth 3% to us." };
    if (c.years < 2) return { input: { ...c, years: 2 }, note: "Offering 4% off for a second year." };
    if (!c.reference) return { input: { ...c, reference: true }, note: "Asking if we may name them. It costs them nothing." };
    if (c.extra < o.earned && !has("margin")) return { input: { ...c, extra: o.earned }, note: `They've earned an extra ${o.earned / 100}%.` };
    if (spare) return { input: { ...c, without: [...c.without, spare[1]] }, note: `Leaving out ${c.items[spare[1]].name}, which they don't need.` };
    return { stop: "I've traded everything there is to trade." };
  },
};
export const nextMove = (engine, input, output, memo, more = {}) => METHODS[engine](input, output, memo, more);
