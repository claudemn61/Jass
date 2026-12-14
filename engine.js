// ── Jass-Engine (Schieber) ──────────────────────────────────────────────
// Reine Spiellogik ohne UI: Karten, Punkte, Stichregeln, Weis, Stöck,
// Rundenabrechnung und die Computer-Spieler. Wird im Browser als
// window.JassEngine bereitgestellt und kann in Node per require() getestet
// werden.
//
// Kartenkodierung: id = farbe * 9 + rang
//   Farbe: 0 Schellen/Ecken, 1 Rosen/Herz, 2 Schilten/Schaufel, 3 Eicheln/Kreuz
//   Rang:  0=6 1=7 2=8 3=9 4=10(Banner) 5=Under/Bube 6=Ober/Dame 7=König 8=Ass
// Trumpfmodus t: 0..3 = Farbe, 4 = Obenabe, 5 = Undenufe
// Sitze: 0 = Du (unten), 1 = rechts, 2 = Partner (oben), 3 = links.
// Gespielt wird im Gegenuhrzeigersinn: 0 → 1 → 2 → 3.
// Teams: Sitz % 2 → Team 0 = Du + Partner, Team 1 = Gegner.
(function (root) {
  const OBE = 4, UNDE = 5;
  const ALL = Array.from({ length: 36 }, (_, i) => i);

  const suitOf = (id) => Math.floor(id / 9);
  const rankOf = (id) => id % 9;
  const team = (p) => p % 2;

  const TRUMP_PTS = [0, 0, 0, 14, 10, 20, 3, 4, 11];
  const PLAIN_PTS = [0, 0, 0, 0, 10, 2, 3, 4, 11];
  const OBE_PTS   = [0, 0, 8, 0, 10, 2, 3, 4, 11];
  const UNDE_PTS  = [11, 0, 8, 0, 10, 2, 3, 4, 0];
  // Stärke im Trumpf: Under > 9 (Nell) > Ass > König > Ober > 10 > 8 > 7 > 6
  const TRUMP_STR = [1, 2, 3, 8, 4, 9, 5, 6, 7];

  function points(id, t) {
    const s = suitOf(id), r = rankOf(id);
    if (t < 4) return s === t ? TRUMP_PTS[r] : PLAIN_PTS[r];
    return t === OBE ? OBE_PTS[r] : UNDE_PTS[r];
  }
  const isTrump = (id, t) => t < 4 && suitOf(id) === t;
  const plainStr = (r, t) => (t === UNDE ? 8 - r : r);

  // Stichkraft einer Karte bezogen auf die ausgespielte Farbe
  function power(id, led, t) {
    if (isTrump(id, t)) return 100 + TRUMP_STR[rankOf(id)];
    if (suitOf(id) === led) return 10 + plainStr(rankOf(id), t);
    return 0;
  }

  function trickWinnerIdx(trick, t) {
    const led = suitOf(trick[0].c);
    let best = 0, bp = -1;
    trick.forEach((e, i) => { const p = power(e.c, led, t); if (p > bp) { bp = p; best = i; } });
    return best;
  }

  // Erlaubte Karten nach Schieber-Regeln:
  // - Farbe angeben, stechen ist immer erlaubt
  // - Trumpf-Under (Puur) muss nie angegeben werden
  // - Untertrumpfen verboten, ausser man hat nur noch Trumpf
  function legalCards(hand, trick, t) {
    if (!trick.length) return hand.slice();
    const led = suitOf(trick[0].c);
    const follow = hand.filter((c) => suitOf(c) === led);
    if (t >= 4) return follow.length ? follow : hand.slice();
    const buur = t * 9 + 5;
    if (led === t) {
      const ohneBuur = follow.filter((c) => c !== buur);
      return ohneBuur.length ? follow : hand.slice();
    }
    let hi = -1;
    trick.forEach((e) => { if (isTrump(e.c, t)) hi = Math.max(hi, TRUMP_STR[rankOf(e.c)]); });
    const onlyTrumps = hand.every((c) => isTrump(c, t));
    const base = follow.length ? follow.concat(hand.filter((c) => isTrump(c, t))) : hand.slice();
    const res = base.filter((c) => !isTrump(c, t) || hi < 0 || onlyTrumps || TRUMP_STR[rankOf(c)] > hi);
    return res.length ? res : base;
  }

  // ── Weis ──
  const SEQ_PTS = { 3: 20, 4: 50, 5: 100, 6: 150, 7: 200, 8: 250, 9: 300 };
  const SEQ_NAME = { 3: "Dreiblatt", 4: "Vierblatt", 5: "Fünfblatt", 6: "Sechsblatt", 7: "Siebenblatt", 8: "Achtblatt", 9: "Neunblatt" };

  function findWeis(hand) {
    const res = [];
    for (let s = 0; s < 4; s++) {
      const rs = hand.filter((c) => suitOf(c) === s).map(rankOf).sort((a, b) => a - b);
      let i = 0;
      while (i < rs.length) {
        let j = i;
        while (j + 1 < rs.length && rs[j + 1] === rs[j] + 1) j++;
        const len = j - i + 1;
        if (len >= 3) res.push({ type: "seq", s, lo: rs[i], hi: rs[j], len, pts: SEQ_PTS[len] });
        i = j + 1;
      }
    }
    // Vier Gleiche (Schweizer Jassverzeichnis, «Überblick: Weisregeln»): alle Kartenwerte 6 bis Ass
    // zählen 100, vier Nell (9) 150, vier Under 200 – auch bei Obenabe und Undenufe
    for (let r = 0; r < 9; r++) {
      if (hand.filter((c) => rankOf(c) === r).length === 4) {
        res.push({ type: "four", r, pts: r === 5 ? 200 : r === 3 ? 150 : 100 });
      }
    }
    return res;
  }

  // Rangfolge bei gleichhohen Weisen (verbindlich nach Schweizer Jassverzeichnis), in dieser Reihenfolge:
  // 1. mehr Punkte; 2. eine Reihenfolge hat Vorrang vor vier Gleichen; 3. die höhere Karte des Weis
  // (bei Undenufe die tiefste); 4. gleiche höchste Karte: die in der Trumpffarbe gilt;
  // 5. sonst gilt, wer in der Spielreihenfolge zuerst dran ist (Vorhand) – siehe resolveWeis
  function weisKey(w, t) {
    const height = w.type === "four" ? (t === UNDE ? 8 - w.r : w.r) : (t === UNDE ? 8 - w.lo : w.hi);
    return [w.pts, w.type === "seq" ? 1 : 0, height, w.type === "seq" && w.s === t ? 1 : 0];
  }
  function cmpKey(a, b) {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
  }

  // Nur das Team mit dem höchsten Einzelweis schreibt (alle seine Weise).
  // Gleichstand: wer in der Spielreihenfolge früher dran ist, gewinnt.
  // skip (optional): Spieler, die ihren Weis nicht ansagen, sind nicht beteiligt
  function resolveWeis(hands, t, leader, skip) {
    const byPlayer = hands.map((h, p) => (skip && skip[p] ? [] : findWeis(h)));
    let bestP = -1, bestKey = null;
    for (let k = 0; k < 4; k++) {
      const p = (leader + k) % 4;
      byPlayer[p].forEach((w) => {
        const key = weisKey(w, t);
        if (!bestKey || cmpKey(key, bestKey) > 0) { bestKey = key; bestP = p; }
      });
    }
    const pts = [0, 0];
    let winnerTeam = null;
    if (bestP >= 0) {
      winnerTeam = team(bestP);
      for (let p = 0; p < 4; p++) if (team(p) === winnerTeam) byPlayer[p].forEach((w) => (pts[winnerTeam] += w.pts));
    }
    return { byPlayer, winnerTeam, pts };
  }

  function findStoeck(hands, t) {
    if (t >= 4) return null;
    for (let p = 0; p < 4; p++) if (hands[p].includes(t * 9 + 6) && hands[p].includes(t * 9 + 7)) return p;
    return null;
  }

  function multiplier(t, mode) {
    if (mode === "einfach") return 1;
    if (t >= 4) return 3;
    return t === 0 || t === 2 ? 2 : 1; // Schellen/Schilten doppelt, Rosen/Eicheln einfach
  }

  function shuffle(arr, rnd) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function deal(rnd) {
    const d = shuffle(ALL, rnd || Math.random);
    return [0, 1, 2, 3].map((p) => d.slice(p * 9, p * 9 + 9));
  }

  // Sortierung der Hand für die Anzeige: nach Farbe, innerhalb absteigend.
  // Trumpf wird nach vorne genommen, sobald er bestimmt ist.
  function sortHand(hand, t) {
    const suitOrder = [3, 1, 2, 0];
    const so = (s) => (t != null && t < 4 && s === t ? -1 : suitOrder.indexOf(s));
    // Innerhalb der Farbe immer Ass → 6, auch bei Undenufe nicht umgekehrt; Trumpf nach Trumpfstärke
    const str = (c) => (t != null && isTrump(c, t) ? 20 + TRUMP_STR[rankOf(c)] : rankOf(c));
    return hand.slice().sort((a, b) => so(suitOf(a)) - so(suitOf(b)) || str(b) - str(a));
  }

  // ── Computer-Spieler ──
  function evalTrump(hand, m) {
    let sc = 0;
    if (m < 4) {
      const tr = hand.filter((c) => suitOf(c) === m).map(rankOf);
      const val = { 5: 25, 3: 18, 8: 12, 7: 8, 6: 7, 4: 6, 2: 4, 1: 4, 0: 4 };
      tr.forEach((r) => (sc += val[r]));
      if (tr.length >= 4) sc += (tr.length - 3) * 8;
      if (tr.length <= 2) sc -= 15;
      if (tr.includes(5) && tr.includes(3)) sc += 6;
      hand.forEach((c) => {
        if (suitOf(c) === m) return;
        const r = rankOf(c);
        if (r === 8) sc += 10;
        else if (r === 7 && hand.includes(suitOf(c) * 9 + 8)) sc += 5;
      });
    } else {
      for (let s = 0; s < 4; s++) {
        const ord = hand.filter((c) => suitOf(c) === s).map((c) => plainStr(rankOf(c), m)).sort((a, b) => b - a);
        let k = 8, sure = 0;
        for (const x of ord) { if (x === k) { sure++; k--; } else break; }
        sc += sure * 14;
        if (sure > 0 && ord.length > sure) sc += (ord.length - sure) * (sure >= 2 ? 6 : 2);
        if (sure === 0 && ord[0] === 7 && ord.length >= 2) sc += 5;
        if (ord.length && ord[ord.length - 1] <= 2 && sure === 0) sc -= 3;
      }
    }
    return sc;
  }

  // Nur einfach zählende Trümpfe (bei gestaffelter Zählung): Rosen (1) und Eicheln (3)
  const CHEAP = [1, 3];
  const CHEAP_HIT = 0.65;    // Simulation: Anteil der Verteilungen mit ≥ 100 Punkten
  const SAFE_WEAK = 0;     // Pflichtwahl: Erwartungswert (roh) unter dieser Schwelle = schwache Hand → nur einfach zählende Trümpfe
  const SAFE_MATCH = 250;   // Zusatzgewicht pro simuliertem Konter-Match bei der Pflichtwahl nach dem Schieben (roh, × Multiplikator)
  const CHEAP_MIN_SC = 56;   // Heuristik: Mindestwertung für Rosen/Eicheln aus der Vorhand
  function botChooseTrump(hand, canPush, multMode) {
    let best = 0, bestSc = -Infinity;
    for (let m = 0; m < 6; m++) { const sc = evalTrump(hand, m); if (sc > bestSc) { bestSc = sc; best = m; } }
    if (canPush && bestSc < 52) return "push";
    if (canPush && multMode === "stufe" && CHEAP.includes(best) && bestSc < CHEAP_MIN_SC) return "push";
    return best;
  }

  // Partnersignale aus dem Spielverlauf: erste verworfene Farbe je Spieler
  // (Farbe nicht angegeben und nicht gestochen) und Anzahl Abwürfe.
  function signals(tricks, t) {
    const first = [null, null, null, null], discards = [0, 0, 0, 0];
    tricks.forEach((tr) => {
      if (!tr.length) return;
      const led = suitOf(tr[0].c);
      for (let i = 1; i < tr.length; i++) {
        const e = tr[i];
        if (suitOf(e.c) !== led && !isTrump(e.c, t)) {
          if (first[e.p] == null) first[e.p] = suitOf(e.c);
          discards[e.p]++;
        }
      }
    });
    return { first, discards };
  }

  // ctx: { hand, trick, t, played, p, declarer, tricks? }
  // tricks = bisherige Stiche ([{p,c}]); ohne sie entfallen die Partnerregeln.
  function botPlay(ctx) {
    const { hand, trick, t, played, p, declarer } = ctx;
    const legal = legalCards(hand, trick, t);
    if (legal.length === 1) return legal[0];
    const partner = (p + 2) % 4;
    const sig = ctx.tricks ? signals(ctx.tricks.concat([trick]), t) : null;
    const inTrick = trick.map((e) => e.c);
    const unknown = ALL.filter((c) => !played.includes(c) && !hand.includes(c) && !inTrick.includes(c));
    const trumpsOut = t < 4 && unknown.some((u) => isTrump(u, t));
    const beatsAll = (c) => {
      if (isTrump(c, t)) return !unknown.some((u) => isTrump(u, t) && TRUMP_STR[rankOf(u)] > TRUMP_STR[rankOf(c)]);
      return !unknown.some((u) => suitOf(u) === suitOf(c) && plainStr(rankOf(u), t) > plainStr(rankOf(c), t));
    };
    const str = (c) => (isTrump(c, t) ? 20 + TRUMP_STR[rankOf(c)] : plainStr(rankOf(c), t));
    const cheap = (c) => points(c, t) * 3 + (isTrump(c, t) ? 30 + TRUMP_STR[rankOf(c)] * 5 : plainStr(rankOf(c), t));
    const byCheap = (arr) => arr.slice().sort((a, b) => cheap(a) - cheap(b));

    // Verwerfen: tiefste Karte der schwächsten Farbe (keine Trümpfe, keine Böcke)
    const verwerfen = (cands) => {
      const pool = cands.filter((c) => !isTrump(c, t));
      if (!pool.length) return null;
      const suitStrength = (s) => hand.filter((c) => suitOf(c) === s)
        .reduce((sum, c) => sum + (beatsAll(c) ? 15 : 0) + points(c, t) + plainStr(rankOf(c), t), 0);
      const suits = [...new Set(pool.map(suitOf))].sort((a, b) => suitStrength(a) - suitStrength(b));
      return byCheap(pool.filter((c) => suitOf(c) === suits[0]))[0];
    };

    if (!trick.length) {
      if (t < 4 && trumpsOut && team(p) === team(declarer)) {
        const top = hand.filter((c) => isTrump(c, t) && beatsAll(c));
        if (top.length) return top[0];
      }
      const bocks = legal.filter((c) => !isTrump(c, t) && beatsAll(c));
      if (bocks.length) return bocks.sort((a, b) => points(b, t) - points(a, t))[0];
      let nonTr = legal.filter((c) => !isTrump(c, t));
      // Farbe, die der Partner verworfen hat (dort ist er schwach), nicht anspielen
      if (sig && sig.first[partner] != null) {
        const ok = nonTr.filter((c) => suitOf(c) !== sig.first[partner]);
        if (ok.length) nonTr = ok;
      }
      return byCheap(nonTr.length ? nonTr : legal)[0];
    }

    const wi = trickWinnerIdx(trick, t);
    const wCard = trick[wi].c;
    const led = suitOf(trick[0].c);
    const partnerWins = team(trick[wi].p) === team(p);
    const last = trick.length === 3;
    const trickPts = trick.reduce((s, e) => s + points(e.c, t), 0);
    const winning = legal.filter((c) => power(c, led, t) > power(wCard, led, t));
    const canFollow = hand.some((c) => suitOf(c) === led);
    const firstDiscard = sig && sig.discards[p] === 0;
    const lowDiscard = () => (!canFollow && verwerfen(legal)) || byCheap(legal)[0];

    // Partner spielt einen Bock an: die Karte direkt darunter zugeben,
    // damit der Partner die Farbe weiterspielen kann.
    if (trick[0].p === partner && wi === 0 && canFollow && beatsAll(wCard)) {
      const under = bockUnter(hand, wCard, unknown, t);
      if (under != null && legal.includes(under)) return under;
    }

    // Erster Abwurf: verwerfen (zeigt dem Partner die schwache Farbe)
    if (!canFollow && firstDiscard) {
      const sticht = partnerWins ? [] : winning.filter((c) => isTrump(c, t));
      if (!(sticht.length && trickPts >= 10)) {
        const v = verwerfen(legal);
        if (v != null) return v;
      }
    }

    if (partnerWins) {
      const sure = last || (beatsAll(wCard) && (isTrump(wCard, t) || !trumpsOut));
      if (sure) {
        // schmieren: punktereiche Karte, aber keine Trümpfe und keine Böcke opfern
        const cand = legal.filter((c) => !isTrump(c, t) && points(c, t) >= 8 && !beatsAll(c));
        if (cand.length) return cand.sort((a, b) => points(b, t) - points(a, t))[0];
      }
      return lowDiscard();
    }

    if (winning.length) {
      const sureWins = winning.filter((c) => last || beatsAll(c) && (isTrump(c, t) || !trumpsOut || suitOf(c) === led));
      const nonTrWin = byCheap(sureWins.filter((c) => !isTrump(c, t)));
      if (nonTrWin.length) return last ? nonTrWin[0] : nonTrWin[nonTrWin.length - 1];
      const trWin = byCheap(winning.filter((c) => isTrump(c, t)));
      if (trWin.length) {
        const c = trWin[0];
        const r = rankOf(c);
        const precious = r === 5 || r === 3; // Puur/Nell nicht für wenig verschwenden
        if (trickPts >= (precious ? 15 : 8) || (last && trickPts >= 5)) return c;
      }
      if (last) {
        const anyWin = byCheap(winning.filter((c) => !isTrump(c, t)));
        if (anyWin.length) return anyWin[0];
      }
    }
    return lowDiscard();
  }

  // Höchste eigene Karte derselben Farbe direkt unter `top`, d.h. keine
  // unbekannte Karte liegt dazwischen. null, wenn es keine solche gibt.
  function bockUnter(hand, top, unknown, t) {
    const s = suitOf(top);
    const val = (c) => (isTrump(c, t) ? TRUMP_STR[rankOf(c)] : plainStr(rankOf(c), t));
    const mine = hand.filter((c) => suitOf(c) === s && val(c) < val(top)).sort((a, b) => val(b) - val(a));
    if (!mine.length) return null;
    const cand = mine[0];
    const between = unknown.some((u) => suitOf(u) === s && val(u) < val(top) && val(u) > val(cand));
    return between ? null : cand;
  }

  // ── Rundenabrechnung ──
  // round: { trump, trickPts:[a,b], tricks:[a,b], weis:{pts}, stoeck: Sitz|null }
  // Reihenfolge für das Erreichen der Zielpunkte: Stöck – Weis – Stich.
  function scoreRound(round, multMode) {
    const m = multiplier(round.trump, multMode);
    const trick = round.trickPts.slice();
    let match = null;
    if (round.tricks[0] === 9) { trick[0] = 257; trick[1] = 0; match = 0; }
    if (round.tricks[1] === 9) { trick[1] = 257; trick[0] = 0; match = 1; }
    const weis = round.weis ? round.weis.pts.slice() : [0, 0];
    const stoeck = [0, 0];
    if (round.stoeck != null) stoeck[team(round.stoeck)] = 20;
    const total = [0, 1].map((i) => (trick[i] + weis[i] + stoeck[i]) * m);
    return { mult: m, trick, weis, stoeck, match, total };
  }

  function applyScore(scores, res, target) {
    const s = scores.slice();
    let winner = null;
    const step = (arr) => {
      [0, 1].forEach((i) => (s[i] += arr[i] * res.mult));
      if (winner == null) {
        const hit = [0, 1].filter((i) => s[i] >= target);
        if (hit.length === 1) winner = hit[0];
        else if (hit.length === 2) winner = arr[0] >= arr[1] ? 0 : 1;
      }
    };
    step(res.stoeck); step(res.weis); step(res.trick);
    return { scores: s, winner };
  }


  // ── Stärkere Computer-Spieler: Monte-Carlo-Suche ──
  // Die unbekannten Karten werden mehrfach zufällig auf die anderen Spieler
  // verteilt (unter Beachtung bekannter Fehlfarben und gezeigter Weis-Karten),
  // die Runde wird für jede erlaubte Karte mit der Heuristik (botPlay inkl.
  // Partnerregeln) zu Ende gespielt und die Karte mit dem besten
  // durchschnittlichen Punkteunterschied gewählt. Gegen Spielende zählt
  // zusätzlich, welches Team zuerst die Zielpunkte erreicht (Bedanken).

  const WIN_BONUS = 400; // Gewicht "Spiel gewonnen" in rohen Punkten
  const CONV_TOL = 6;    // Partnerregel gilt, solange sie im Schnitt max. so viel kostet

  // Fehlfarben aus dem bisherigen Spielverlauf ableiten.
  // void[p][s] = true: Spieler p hat sicher keine Karte der Farbe s
  // (bei Trumpf: ausser evtl. dem Puur, der nie angegeben werden muss).
  function inferVoids(tricks, t) {
    const v = [0, 1, 2, 3].map(() => [false, false, false, false]);
    tricks.forEach((tr) => {
      if (!tr.length) return;
      const led = suitOf(tr[0].c);
      for (let i = 1; i < tr.length; i++) if (suitOf(tr[i].c) !== led) v[tr[i].p][led] = true;
    });
    return v;
  }

  // Karten, aus denen ein Weis besteht
  function weisCards(w) {
    if (w.type === "four") return [0, 1, 2, 3].map((s) => s * 9 + w.r);
    const out = [];
    for (let r = w.lo; r <= w.hi; r++) out.push(w.s * 9 + r);
    return out;
  }
  // Nach dem ersten Stich zeigt das Team mit dem höchsten Weis seine Karten:
  // known[p] = noch nicht gespielte, bekannte Karten von Spieler p
  function knownFromWeis(weis, played) {
    const known = [[], [], [], []];
    if (!weis || weis.winnerTeam == null) return known;
    for (let p = 0; p < 4; p++) {
      if (team(p) !== weis.winnerTeam) continue;
      const set = new Set();
      weis.byPlayer[p].forEach((w) => weisCards(w).forEach((c) => set.add(c)));
      known[p] = [...set].filter((c) => !played.includes(c));
    }
    return known;
  }

  function makeRng(seed) {
    let x = seed >>> 0 || 1;
    return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
  }

  // Unbekannte Karten auf die Spieler `others` mit Kartenzahl `need` verteilen
  function sampleHands(unknown, others, need, voids, t, rnd) {
    const buur = t < 4 ? t * 9 + 5 : -1;
    const allowed = (p, c) => !voids[p][suitOf(c)] || c === buur; // Puur trotz Fehlfarbe möglich
    for (let attempt = 0; attempt < 30; attempt++) {
      const cards = shuffle(unknown, rnd);
      // eingeschränkte Karten zuerst verteilen
      cards.sort((a, b) => others.filter((p) => allowed(p, a)).length - others.filter((p) => allowed(p, b)).length);
      const hands = {}, left = {};
      others.forEach((p) => { hands[p] = []; left[p] = need[p]; });
      let ok = true;
      for (const c of cards) {
        const cand = others.filter((p) => left[p] > 0 && allowed(p, c));
        if (!cand.length) { ok = false; break; }
        let tot = 0; cand.forEach((p) => (tot += left[p]));
        let x = rnd() * tot, pick = cand[cand.length - 1];
        for (const p of cand) { x -= left[p]; if (x < 0) { pick = p; break; } }
        hands[pick].push(c); left[pick]--;
      }
      if (ok) return hands;
    }
    // Rückfall: ohne Fehlfarben-Einschränkung
    const cards = shuffle(unknown, rnd), hands = {};
    let i = 0;
    others.forEach((p) => { hands[p] = cards.slice(i, i + need[p]); i += need[p]; });
    return hands;
  }

  // Runde ab gegebenem Zustand mit der Heuristik zu Ende spielen.
  // hist: bisherige volle Stiche; trick: laufender Stich (darf voll sein).
  // eg (optional): { run:[a,b], mult, target } für Bedanken.
  // Liefert Punkte/Stiche ab jetzt und ggf. das Team, das zuerst das Ziel erreicht.
  function rollout(hands, hist, trick, turn, t, declarer, eg) {
    hands = hands.map((h) => h.slice());
    hist = hist.slice();
    trick = trick.slice();
    const played = [];
    hist.forEach((tr) => tr.forEach((e) => played.push(e.c)));
    const pts = [0, 0], tricks = [0, 0];
    const run = eg ? eg.run.slice() : null;
    let winner = null;
    let p = turn;
    while (hist.length < 9) {
      while (trick.length < 4) {
        const c = botPlay({ hand: hands[p], trick, t, played, p, declarer, tricks: hist });
        hands[p] = hands[p].filter((x) => x !== c);
        trick.push({ p, c });
        p = (p + 1) % 4;
      }
      const w = trick[trickWinnerIdx(trick, t)].p;
      let sum = 0;
      for (const e of trick) { sum += points(e.c, t); played.push(e.c); }
      if (hist.length === 8) sum += 5;
      pts[team(w)] += sum; tricks[team(w)]++;
      if (run && winner == null) {
        run[team(w)] += sum * eg.mult;
        if (run[team(w)] >= eg.target) winner = team(w);
      }
      hist.push(trick);
      trick = []; p = w;
    }
    return { pts, tricks, winner };
  }

  // Wert eines Rollouts aus Sicht von myTeam
  function rolloutValue(r, myTeam, won) {
    let mine = r.pts[myTeam], theirs = r.pts[1 - myTeam];
    if (won[myTeam] + r.tricks[myTeam] === 9) mine += 100;
    if (won[1 - myTeam] + r.tricks[1 - myTeam] === 9) theirs += 100;
    let v = mine - theirs;
    if (r.winner === myTeam) v += WIN_BONUS;
    else if (r.winner === 1 - myTeam) v -= WIN_BONUS;
    return v;
  }

  // Partnerregeln (Verwerfen beim ersten Abwurf, Bock-Untergabe), die der
  // Simulation vorgehen, sofern sie nicht deutlich Punkte kosten.
  function conventionCard(ctx, played) {
    const { hand, trick, t, p } = ctx;
    if (!trick.length) return null;
    const legal = legalCards(hand, trick, t);
    const led = suitOf(trick[0].c);
    const canFollow = hand.some((c) => suitOf(c) === led);
    const partner = (p + 2) % 4;
    const inTrick = trick.map((e) => e.c);
    const unknown = ALL.filter((c) => !played.includes(c) && !hand.includes(c) && !inTrick.includes(c));
    const wi = trickWinnerIdx(trick, t);
    if (trick[0].p === partner && wi === 0 && canFollow) {
      const top = trick[0].c;
      const bock = isTrump(top, t)
        ? !unknown.some((u) => isTrump(u, t) && TRUMP_STR[rankOf(u)] > TRUMP_STR[rankOf(top)])
        : !unknown.some((u) => suitOf(u) === led && plainStr(rankOf(u), t) > plainStr(rankOf(top), t));
      if (bock) {
        const u = bockUnter(hand, top, unknown, t);
        if (u != null && legal.includes(u)) return u;
      }
    }
    if (!canFollow) {
      const sig = signals((ctx.tricks || []).concat([trick]), t);
      if (sig.discards[p] === 0) {
        const c = botPlay(ctx); // enthält die Verwerfen-Regel
        if (!isTrump(c, t) && suitOf(c) !== led) return c;
      }
    }
    return null;
  }

  // ctx wie botPlay, zusätzlich:
  //   tricks (bisherige volle Stiche, Pflicht), tricksWon ([a,b]),
  //   weis (resolveWeis-Ergebnis, sichtbar ab dem 2. Stich),
  //   endgame ({ run:[a,b] bisher gutgeschrieben inkl. Multiplikator, mult, target }),
  //   samples, seed (optional)
  function botPlaySmart(ctx) {
    const { hand, trick, t, p, declarer } = ctx;
    const legal = legalCards(hand, trick, t);
    if (legal.length === 1) return legal[0];
    const history = ctx.tricks || [];
    const played = [];
    history.forEach((tr) => tr.forEach((e) => played.push(e.c)));
    const trickNo = history.length;
    const inTrick = trick.map((e) => e.c);
    const known = trickNo >= 1 ? knownFromWeis(ctx.weis, played.concat(inTrick)) : [[], [], [], []];
    const others = [1, 2, 3].map((k) => (p + k) % 4);
    const knownSet = new Set();
    others.forEach((q) => known[q].forEach((c) => knownSet.add(c)));
    const unknown = ALL.filter((c) => !played.includes(c) && !hand.includes(c) && !inTrick.includes(c) && !knownSet.has(c));
    const voids = inferVoids(history.concat([trick]), t);
    const need = {};
    others.forEach((q) => {
      let n = 9 - trickNo;
      if (trick.some((e) => e.p === q)) n--;
      need[q] = n - known[q].length;
    });
    const rnd = makeRng(ctx.seed != null ? ctx.seed : Math.floor(Math.random() * 1e9));
    const budget = ctx.samples || Math.max(16, Math.min(60, Math.floor(320 / legal.length)));
    const myTeam = team(p);
    const won = ctx.tricksWon || [0, 0];
    const score = legal.map(() => 0);
    for (let k = 0; k < budget; k++) {
      const sh = sampleHands(unknown, others, need, voids, t, rnd);
      const hands = [];
      hands[p] = hand; others.forEach((q) => (hands[q] = sh[q].concat(known[q])));
      legal.forEach((c, i) => {
        const h2 = hands.slice(); h2[p] = hand.filter((x) => x !== c);
        const r = rollout(h2, history, trick.concat([{ p, c }]), (p + 1) % 4, t, declarer, ctx.endgame);
        score[i] += rolloutValue(r, myTeam, won);
      });
    }
    let best = 0;
    for (let i = 1; i < legal.length; i++) if (score[i] > score[best]) best = i;
    // ctx.info (optional): Ergebnis der Simulation für die Anzeige im Lernmodus
    if (ctx.info) { ctx.info.n = budget; ctx.info.cards = legal.slice(); ctx.info.avg = score.map((x) => x / budget); ctx.info.conv = false; }
    const conv = conventionCard(ctx, played);
    if (conv != null) {
      const ci = legal.indexOf(conv);
      if (ci >= 0 && score[ci] >= score[best] - CONV_TOL * budget) { if (ctx.info) ctx.info.conv = ci !== best; return conv; }
    }
    return legal[best];
  }

  // Trumpfwahl per Simulation: für jeden Modus zufällige Verteilungen der
  // übrigen 27 Karten durchspielen; Wert = (Punkteunterschied inkl. Weis und
  // Stöck) × Multiplikator, plus Bonus/Malus fürs Erreichen der Zielpunkte.
  // Schieben wird gleich bewertet: der Partner wählt dann mit der Heuristik.
  // opts: { samples, seed, scores:[a,b], target }
  function botChooseTrumpSmart(hand, canPush, p, multMode, opts) {
    opts = opts || {};
    const rnd = makeRng(opts.seed != null ? opts.seed : Math.floor(Math.random() * 1e9));
    const n = opts.samples || 24;
    const others = [1, 2, 3].map((k) => (p + k) % 4);
    const unknown = ALL.filter((c) => !hand.includes(c));
    const myTeam = team(p);
    const val = [0, 0, 0, 0, 0, 0];
    const matchAgainst = [0, 0, 0, 0, 0, 0]; // Verteilungen, in denen die Gegner alle 9 Stiche machen (Konter-Match)
    // Nach dem Schieben muss der Partner wählen, die Vorhand (Schieber) spielt aus
    const lead = canPush ? p : (p + 2) % 4;
    const hit100 = [0, 0, 0, 0, 0, 0]; // in wie vielen Verteilungen das eigene Team (Stiche + Weis + Stöck) ≥ 100 Punkte erreicht
    let pushVal = 0;
    const noVoids = [0, 1, 2, 3].map(() => [false, false, false, false]);
    const need = {}; others.forEach((q) => (need[q] = 9));
    const evalMode = (hands, m, count) => {
      const mult = multiplier(m, multMode);
      const weis = resolveWeis(hands, m, p).pts;
      const st = findStoeck(hands, m);
      const stoeck = [0, 0]; if (st != null) stoeck[team(st)] = 20;
      let eg = null, pre = null;
      if (opts.scores && opts.target) {
        // Stöck und Weis zählen vor den Stichen
        const run = opts.scores.slice();
        for (const part of [stoeck, weis]) {
          [0, 1].forEach((i) => (run[i] += part[i] * mult));
          if (pre == null) { const hit = [0, 1].filter((i) => run[i] >= opts.target); if (hit.length) pre = hit[0]; }
        }
        eg = { run, mult, target: opts.target };
      }
      const r = rollout(hands, [], [], lead, m, lead, pre == null ? eg : null);
      if (count && r.tricks[1 - myTeam] === 9) matchAgainst[m]++;
      if (count && r.pts[myTeam] + weis[myTeam] + stoeck[myTeam] + (r.tricks[myTeam] === 9 ? 100 : 0) >= 100) hit100[m]++;
      if (pre != null) r.winner = pre;
      let v = rolloutValue(r, myTeam, [0, 0]) + (weis[myTeam] - weis[1 - myTeam]) + (stoeck[myTeam] - stoeck[1 - myTeam]);
      const bonus = r.winner === myTeam ? WIN_BONUS : r.winner === 1 - myTeam ? -WIN_BONUS : 0;
      return (v - bonus) * mult + bonus;
    };
    for (let k = 0; k < n; k++) {
      const sh = sampleHands(unknown, others, need, noVoids, 0, rnd);
      const hands = []; hands[p] = hand; others.forEach((q) => (hands[q] = sh[q]));
      for (let m = 0; m < 6; m++) val[m] += evalMode(hands, m, true);
      if (canPush) pushVal += evalMode(hands, botChooseTrump(hands[(p + 2) % 4], false), false);
    }
    // Nach dem Schieben (Pflichtwahl des Partners): vorsichtig wählen – jeder simulierte Konter-Match kostet zusätzlich
    if (!canPush) for (let m = 0; m < 6; m++) val[m] -= matchAgainst[m] * SAFE_MATCH * multiplier(m, multMode);
    let best = 0;
    for (let m = 1; m < 6; m++) if (val[m] > val[best]) best = m;
    // Für die Empfehlung an den Menschen: Simulationswerte und Grund der Entscheidung mitschreiben (ändert nichts am Ergebnis)
    const inf = opts.info;
    if (inf) { inf.n = n; inf.avg = val.map((v) => v / n); inf.push = canPush ? pushVal / n : null; inf.hit = hit100.map((h) => h / n); inf.top = best; inf.why = "best"; }
    // Pflichtwahl mit schwacher Hand (kein klar positiver Erwartungswert): einfach zählende Trümpfe (Rosen/Eicheln) bevorzugen,
    // damit eine Niederlage nur einfach zählt
    if (!canPush && multMode === "stufe" && val[best] / n < SAFE_WEAK && !CHEAP.includes(best)) { best = val[CHEAP[0]] >= val[CHEAP[1]] ? CHEAP[0] : CHEAP[1]; if (inf) inf.why = "weak"; }
    if (canPush && pushVal > val[best]) { if (inf) inf.why = "push"; return "push"; }
    // Strategie für alle: Vorhand wählt Rosen oder Eicheln (nur einfach zählend) nur, wenn 100 Punkte
    // realistisch sind (≥ CHEAP_HIT der Verteilungen), sonst schieben
    if (canPush && multMode === "stufe" && CHEAP.includes(best) && hit100[best] / n < CHEAP_HIT) { if (inf) inf.why = "cheap"; return "push"; }
    return best;
  }

  // Kurze Begründung, warum die Karte c gespielt wurde (für den Lernmodus «Offene Karten»).
  // Beurteilt die Karte nachträglich aus der Spielsituation – gilt für Stufe «Normal» und «Stark».
  // ctx wie bei botPlay: { hand, trick, t, p, tricks }
  function explainPlay(ctx, c) {
    const { hand, trick, t, p } = ctx;
    const played = [];
    (ctx.tricks || []).forEach((tr) => tr.forEach((e) => played.push(e.c)));
    const inTrick = trick.map((e) => e.c);
    const unknown = ALL.filter((x) => !played.includes(x) && !hand.includes(x) && !inTrick.includes(x));
    const trumpOut = t < 4 && unknown.some((u) => isTrump(u, t));
    const isBock = (card) => (isTrump(card, t)
      ? !unknown.some((u) => isTrump(u, t) && TRUMP_STR[rankOf(u)] > TRUMP_STR[rankOf(card)])
      : !unknown.some((u) => suitOf(u) === suitOf(card) && plainStr(rankOf(u), t) > plainStr(rankOf(card), t)));
    const partner = (p + 2) % 4;
    const tr = isTrump(c, t);
    // Ausspielen
    if (!trick.length) {
      if (tr) return isBock(c) ? "Spielt den höchsten Trumpf aus, um die Trümpfe der Gegner zu ziehen" : "Spielt Trumpf aus, um die Trümpfe der Gegner zu ziehen";
      if (isBock(c) && !trumpOut) return "Spielt einen Bock (höchste Karte der Farbe, kein Trumpf mehr draussen) – sicherer Stich";
      if (isBock(c)) return "Spielt die höchste Karte der Farbe aus – meist ein sicherer Stich";
      if (points(c, t) === 0 || points(c, t) <= 4) return "Spielt eine tiefe Karte aus, ohne viele Punkte zu riskieren";
      return "Spielt diese Farbe aus";
    }
    const led = suitOf(trick[0].c);
    const cur = trick.concat([{ p, c }]);
    const iWin = cur[trickWinnerIdx(cur, t)].p === p;
    const curWinner = trick[trickWinnerIdx(trick, t)].p;
    const last = trick.length === 3;
    const follow = suitOf(c) === led || (isTrump(trick[0].c, t) && tr);
    if (iWin) {
      if (tr && !isTrump(trick[0].c, t)) return last ? "Sticht als Letzter mit Trumpf – der Stich ist sicher" : "Sticht mit Trumpf, um den Stich zu holen";
      if (isBock(c)) return "Gewinnt den Stich mit dem Bock (höchste Karte der Farbe)";
      return last ? "Gewinnt den Stich als Letzter mit der Karte, die gerade reicht" : "Gewinnt den Stich mit einer hohen Karte";
    }
    if (curWinner === partner) {
      if (!follow && !tr) return "Der Partner holt den Stich – verwirft eine schwache Farbe";
      if (points(c, t) >= 10) return "Der Partner holt den Stich – schmiert ihm Punkte zu";
      return "Der Partner holt den Stich – gibt eine tiefe Karte";
    }
    if (!follow && !tr) {
      const hasTrump = t < 4 && hand.some((x) => isTrump(x, t));
      return hasTrump ? "Verzichtet aufs Stechen und verwirft die schwächste Farbe" : "Hat weder Farbe noch Trumpf – verwirft die schwächste Farbe";
    }
    if (tr && !isTrump(trick[0].c, t)) return "Sticht, kann den Stich aber nicht sicher gewinnen";
    return "Kann den Stich nicht gewinnen – gibt die tiefste Karte, um nichts zu verschenken";
  }

  // ── Begründung in Worten (Empfehlung «Warum?» und Lernmodus) ──
  // Der Computer entscheidet per Simulation; diese Texte suchen nachträglich den plausibelsten Jass-Grund aus der
  // Spielsituation (Trümpfe, Böcke, Partner, Fehlfarben). Ist die Simulation knapp, steht das dabei.
  // nm: { s: [4 Farbnamen], r: [9 Rangnamen] } im gewählten Kartenspiel
  function cardName(c, t, nm) {
    const r = rankOf(c);
    if (isTrump(c, t) && r === 5) return "Puur (" + nm.s[suitOf(c)] + "-" + nm.r[5] + ")";
    if (isTrump(c, t) && r === 3) return "Nell (" + nm.s[suitOf(c)] + "-9)";
    return nm.s[suitOf(c)] + "-" + nm.r[r];
  }
  const anz = (n, eins, mehr) => (n === 1 ? "1 " + eins : n + " " + mehr);
  const liste = (arr) => (arr.length <= 1 ? arr.join("") : arr.slice(0, -1).join(", ") + " und " + arr[arr.length - 1]);

  // Sichere Stiche von oben (Obenabe) bzw. unten (Undenufe) in einer Farbe: lückenlose Folge ab der höchsten Karte
  function sureRun(hand, s, m) {
    const ord = hand.filter((c) => suitOf(c) === s).map((c) => plainStr(rankOf(c), m)).sort((a, b) => b - a);
    let k = 8, n = 0;
    for (const x of ord) { if (x === k) { n++; k--; } else break; }
    return { n, len: ord.length };
  }

  // Begründung der Trumpfwahl d (0–5 oder "push") für die Hand. o: { canPush, multMode, info, nm }
  function explainTrump(hand, d, o) {
    const nm = o.nm, info = o.info || {};
    const modeN = (m) => (m < 4 ? nm.s[m] : m === OBE ? "Obenabe" : "Undenufe");
    const multTxt = (m) => {
      const x = multiplier(m, o.multMode || "stufe");
      return x === 3 ? "zählt dreifach" : x === 2 ? "zählt doppelt" : "zählt nur einfach";
    };
    const aces = (m) => [0, 1, 2, 3].filter((s) => s !== m && hand.includes(s * 9 + (m === UNDE ? 0 : 8)));
    const suitTxt = (m) => {
      const tr = hand.filter((c) => suitOf(c) === m);
      const r = tr.map(rankOf);
      const puur = r.includes(5), nell = r.includes(3);
      const top = [puur && "Puur", nell && "Nell", r.includes(8) && "Ass", r.includes(7) && "König"].filter(Boolean);
      let s = anz(tr.length, "Trumpf", "Trümpfe") + (top.length ? " mit " + liste(top) : " ohne Puur und Nell");
      if (puur && nell) s += " – die zwei höchsten Trümpfe, damit bestimmst du, wann Trumpf gespielt wird";
      else if (puur) s += " – der Puur ist ein sicherer Stich und muss nie angegeben werden";
      else if (nell && tr.length >= 4) s += " – mit dem Nell und genug Begleitern ist auch der Puur der Gegner zu fangen";
      else if (tr.length >= 5) s += " – mit so vielen Trümpfen behältst du die Kontrolle";
      const a = aces(m).map((x) => nm.s[x]);
      if (a.length) s += ". Dazu " + (a.length === 1 ? "das Ass" : "die Asse") + " in " + liste(a) + (a.length === 1 ? " als sicherer Nebenstich" : " als sichere Nebenstiche");
      const voids = [0, 1, 2, 3].filter((x) => x !== m && !hand.some((c) => suitOf(c) === x)).map((x) => nm.s[x]);
      if (voids.length && tr.length >= 3) s += ". Keine " + liste(voids) + " – dort kannst du sofort stechen";
      return s;
    };
    const plainTxt = (m) => {
      const runs = [0, 1, 2, 3].map((s) => ({ s, ...sureRun(hand, s, m) })).filter((x) => x.n > 0);
      const sure = runs.reduce((a, x) => a + x.n, 0);
      const hi = m === OBE ? "Ass" : "6";
      let s = sure ? sure + " sichere Stiche von " + (m === OBE ? "oben" : "unten") + " (" + liste(runs.map((x) => nm.s[x.s] + (x.n > 1 ? " " + x.n : ""))) + ")" : "kaum sichere Stiche";
      const lang = runs.filter((x) => x.len > x.n && x.n >= 2).map((x) => nm.s[x.s]);
      if (lang.length) s += "; in " + liste(lang) + " werden danach auch die kleineren Karten zu Stichen";
      s += ". Ohne Trumpf kann niemand deine " + (hi === "Ass" ? "Asse" : "Sechser") + " stechen";
      return s;
    };
    const descr = (m) => (m < 4 ? suitTxt(m) : plainTxt(m));
    const close = () => {
      if (!info.avg || d === "push") return "";
      const alt = [0, 1, 2, 3, 4, 5].filter((m) => m !== d).sort((a, b) => info.avg[b] - info.avg[a])[0];
      return info.avg[d] - info.avg[alt] < 8 ? " Knapp: " + modeN(alt) + " wäre fast gleich gut." : "";
    };
    if (d === "push") {
      const b = info.top != null ? info.top : [0, 1, 2, 3, 4, 5].sort((x, y) => evalTrump(hand, y) - evalTrump(hand, x))[0];
      if (info.why === "cheap") return "Dein bester Trumpf wäre " + modeN(b) + " (" + descr(b) + "). Er " + multTxt(b) + ", und 100 Punkte sind damit zu unsicher – lieber den Partner wählen lassen.";
      const maxLen = Math.max(...[0, 1, 2, 3].map((s) => hand.filter((c) => suitOf(c) === s).length));
      const puurs = [0, 1, 2, 3].filter((s) => hand.includes(s * 9 + 5) || hand.includes(s * 9 + 3));
      const a = hand.filter((c) => rankOf(c) === 8).length;
      const gr = [];
      if (!puurs.length) gr.push("kein Under oder Nell für einen starken Trumpf");
      else if (maxLen <= 3) gr.push("keine Farbe mit mehr als " + maxLen + " Karten");
      gr.push(a === 0 ? "kein Ass" : a === 1 ? "nur 1 Ass" : a + " Asse, aber zu wenig dahinter");
      return "Zu wenig für einen eigenen Trumpf: " + liste(gr) + ". Am ehesten ginge " + modeN(b) + ", aber dein Partner macht im Schnitt mehr daraus.";
    }
    let s = modeN(d) + ": " + descr(d) + ".";
    if (info.why === "weak") s = "Du musst wählen, die Hand ist schwach. " + modeN(d) + " " + multTxt(d) + " – geht es schief, kostet es so am wenigsten. " + descr(d) + ".";
    else if (CHEAP.includes(d) && o.multMode !== "einfach") s += " " + modeN(d) + " " + multTxt(d) + (o.canPush ? ", aber 100 Punkte sind realistisch." : " – geht es schief, kostet es weniger.");
    else if (multiplier(d, o.multMode || "stufe") > 1) s += " " + modeN(d) + " " + multTxt(d) + ".";
    if (!o.canPush && info.why !== "weak") s += " Nach dem Schieben musst du wählen – das ist die sicherste Wahl.";
    const w = findWeis(hand).reduce((a, x) => a + x.pts, 0);
    if (w) s += " Dazu " + w + " Weis.";
    return s + close();
  }

  // Begründung für die Karte c in der Spielsituation ctx (wie botPlay/botPlaySmart). o: { nm, names, info }
  function explainPlayWords(ctx, c, o) {
    const { hand, trick, t, p } = ctx;
    const nm = o.nm, names = o.names || ["Du", "Rechts", "Partner", "Links"];
    const you = o.you != null ? o.you : 0; // Sitz des Menschen: «du» statt Name
    const N = (x) => cardName(x, t, nm), S = (s) => nm.s[s];
    const who = (q) => (q === you ? "du" : names[q]);
    // Subjekt mit Verb: v(q, "kann", "kannst")
    const v = (qs, er, du) => { const arr = [].concat(qs); return liste(arr.map(who)) + " " + (arr.length === 1 && arr[0] === you ? du : arr.length > 1 ? er.replace(/t$/, "en").replace(/^kann$/, "können").replace(/^könnte$/, "könnten").replace(/^hat$/, "haben") : er); };
    const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
    const history = ctx.tricks || [];
    const played = [];
    history.forEach((tr) => tr.forEach((e) => played.push(e.c)));
    const inTrick = trick.map((e) => e.c);
    const unknown = ALL.filter((x) => !played.includes(x) && !hand.includes(x) && !inTrick.includes(x));
    const trumpsOut = t < 4 ? unknown.filter((u) => isTrump(u, t)).length : 0;
    const val = (x) => (isTrump(x, t) ? 100 + TRUMP_STR[rankOf(x)] : plainStr(rankOf(x), t));
    const isBock = (x) => !unknown.some((u) => suitOf(u) === suitOf(x) && val(u) > val(x));
    const voids = inferVoids(history.concat([trick]), t);
    const sig = signals(history.concat([trick]), t);
    const partner = (p + 2) % 4;
    const opps = [(p + 1) % 4, (p + 3) % 4];
    const legal = legalCards(hand, trick, t);
    const tr = isTrump(c, t);
    const pts = points(c, t);
    const info = o.info;
    const minPts = Math.min(...legalCards(hand, trick, t).map((x) => points(x, t)));
    const give = () => (pts <= minPts ? N(c) + " ist die billigste Karte" : N(c) + " abgeben (" + (pts ? pts + " Punkte" : "keine Punkte") + ")");
    let s;
    // knappe Entscheidung der Simulation
    const close = () => {
      if (!info || !info.cards || info.cards.length < 2) return "";
      if (info.conv) return " (Partnerregel – kostet laut Simulation kaum etwas.)";
      const i = info.cards.indexOf(c);
      if (i < 0) return "";
      // nur echte Alternativen (andere Farbe, Trumpf statt Nicht-Trumpf oder deutlich andere Punkte), nicht die Nachbarkarte
      const differs = (x) => suitOf(x) !== suitOf(c) || isTrump(x, t) !== tr || Math.abs(points(x, t) - pts) >= 5;
      const alt = info.cards.map((x, k) => [x, info.avg[k]]).filter(([x]) => x !== c && differs(x)).sort((a, b) => b[1] - a[1])[0];
      return alt && info.avg[i] - alt[1] < 1.5 ? " Knapp: " + N(alt[0]) + " wäre fast gleich gut." : "";
    };
    if (legal.length === 1) {
      if (trick.length && suitOf(c) === suitOf(trick[0].c)) return "Einzige erlaubte Karte – " + S(suitOf(c)) + " muss angegeben werden.";
      return "Einzige erlaubte Karte.";
    }
    // ── Ausspielen ──
    if (!trick.length) {
      if (tr) {
        if (isBock(c)) s = N(c) + " ist der höchste Trumpf im Spiel – ein sicherer Stich, und die Gegner müssen Trumpf zugeben";
        else s = "Trumpf anspielen, um den Gegnern die Trümpfe abzunehmen";
        s += trumpsOut ? " (noch " + anz(trumpsOut, "Trumpf", "Trümpfe") + " draussen)." : ".";
        if (!isBock(c) && team(ctx.declarer) === team(p)) s += " Je weniger Trümpfe die Gegner haben, desto sicherer werden die Nebenfarben.";
        return s + close();
      }
      const su = suitOf(c);
      const stech = opps.filter((q) => voids[q][su] && trumpsOut > 0);
      if (isBock(c)) {
        s = N(c) + " ist Bock – keine stärkere " + S(su) + "-Karte mehr im Spiel";
        if (t >= 4) s += ", und ohne Trumpf kann niemand stechen: sicherer Stich";
        else if (trumpsOut === 0) s += ", und kein Trumpf mehr draussen: sicherer Stich";
        else if (stech.length) s += ". Achtung: " + v(stech, "hat", "hast") + " keine " + S(su) + " mehr und " + (stech.length > 1 ? "könnten" : "könnte") + " stechen";
        else s += "; noch hat niemand " + S(su) + " verworfen, also gute Chance auf den Stich";
        const next = hand.filter((x) => x !== c && suitOf(x) === su && !isTrump(x, t) && val(x) < val(c)).sort((a, b) => val(b) - val(a))[0];
        if (next != null && !unknown.some((u) => suitOf(u) === su && val(u) > val(next))) s += ". Danach ist auch " + N(next) + " Bock";
        return s + "." + close();
      }
      if (t < 4 && trumpsOut > 0 && voids[partner][su] && !opps.some((q) => voids[q][su])) return S(su) + " anspielen: " + v(partner, "hat", "hast") + " keine " + S(su) + " mehr und " + (partner === you ? "kannst" : "kann") + " stechen." + close();
      s = pts >= 8
        ? "Kein Bock zum Ausspielen – " + N(c) + " anspielen bringt laut Simulation am meisten, auch wenn " + pts + " Punkte riskiert werden"
        : "Kein Bock zum Ausspielen – " + N(c) + " ist eine " + (t === UNDE ? "schwache" : "kleine") + " Karte (" + (pts ? pts + " Punkte" : "keine Punkte") + "), damit wird wenig riskiert";
      const pd = sig.first[partner];
      if (pd != null && pd !== su) s += "; " + S(pd) + " " + (partner === you ? "hast du" : "hat " + names[partner]) + " verworfen, die Farbe wird nicht angespielt";
      return s + "." + close();
    }
    // ── Zugeben ──
    const led = suitOf(trick[0].c);
    const wi = trickWinnerIdx(trick, t);
    const wCard = trick[wi].c, wP = trick[wi].p;
    const cur = trick.concat([{ p, c }]);
    const iWin = cur[trickWinnerIdx(cur, t)].p === p;
    const last = trick.length === 3;
    const after = [1, 2, 3].map((k) => (p + k) % 4).slice(0, 3 - trick.length);
    const trickPts = trick.reduce((a, e) => a + points(e.c, t), 0);
    const canFollow = hand.some((x) => suitOf(x) === led);
    const follow = suitOf(c) === led;
    const winnerSure = (x, q) => {
      // niemand, der noch spielt, kann x schlagen
      if (!after.length) return true;
      if (!isBock(x)) return false;
      if (isTrump(x, t)) return true;
      return t >= 4 || trumpsOut === 0 || after.every((r) => team(r) === team(q) || !voids[r][suitOf(x)]);
    };
    if (team(wP) === team(p) && !iWin) {
      // Partner liegt vorne
      if (trick[0].p === partner && wi === 0 && follow && isBock(wCard) && val(c) < val(wCard) && !unknown.some((u) => suitOf(u) === led && val(u) < val(wCard) && val(u) > val(c)))
        return cap(v(partner, "spielt", "spielst")) + " Bock (" + N(wCard) + ") – " + N(c) + " direkt darunter zugeben, damit " + who(partner) + " " + S(led) + " weiterspielen " + (partner === you ? "kannst" : "kann") + "." + close();
      const sure = winnerSure(wCard, wP) || (last);
      if (sure && pts >= 8) return cap(v(partner, "holt", "holst")) + " den Stich sicher – " + N(c) + " schmieren, das bringt " + pts + " Punkte." + close();
      if (!canFollow && sig.discards[p] === 0 && !tr) return "Erster Abwurf: " + S(suitOf(c)) + " verwerfen zeigt " + (partner === you ? "dir" : names[partner]) + ", dass hier die schwache Farbe ist." + close();
      if (sure) return cap(v(partner, "holt", "holst")) + " den Stich – " + give() + ", die guten Karten bleiben." + close();
      return cap(v(partner, "liegt", "liegst")) + " vorne, aber " + v(after.filter((q) => team(q) !== team(p)), "kann", "kannst") + " noch übernehmen – darum nichts Wertvolles zugeben." + close();
    }
    if (iWin) {
      const sure = winnerSure(c, p);
      const bockW = isTrump(c, t) ? " ist der höchste Trumpf im Spiel" : " ist Bock";
      if (team(wP) === team(p)) {
        // übernimmt den Stich vom Partner
        const gegner = after.filter((q) => team(q) !== team(p));
        if (gegner.length && !winnerSure(wCard, wP)) return N(wCard) + " von " + who(partner) + " ist nicht sicher – " + v(gegner, "könnte", "könntest") + " noch " + (tr ? "überstechen" : "übernehmen") + ". " + N(c) + (sure ? bockW + ", damit ist der Stich sicher." : " macht es den Gegnern schwerer.") + close();
        return N(c) + " übernimmt den Stich vom Partner, um danach selbst auszuspielen." + close();
      }
      if (tr && !isTrump(trick[0].c, t)) {
        s = N(c) + " sticht – im Stich liegen " + trickPts + " Punkte";
        if (!canFollow) s += ", keine " + S(led) + " mehr auf der Hand";
        const g = after.filter((q) => team(q) !== team(p));
        s += sure ? (last ? "; als Letzter ist der Stich sicher" : "; höher stechen kann niemand mehr") : g.length ? "; " + v(g, "könnte", "könntest") + " noch überstechen" : "";
        return s + "." + close();
      }
      if (sure && last) return "Als Letzter reicht " + N(c) + ", um den Stich (" + (trickPts + pts) + " Punkte) zu holen." + close();
      if (sure) return N(c) + bockW + " – der Stich (" + (trickPts + pts) + " Punkte) ist sicher." + close();
      return N(c) + " übernimmt den Stich (" + (trickPts + pts) + " Punkte); " + v(after, "spielt", "spielst") + " noch – ein Versuch." + close();
    }
    // Stich geht (vorläufig) an die Gegner
    const could = legal.filter((x) => power(x, led, t) > power(wCard, led, t));
    if (could.length) {
      const onlyTr = could.every((x) => isTrump(x, t));
      if (onlyTr && trickPts < 10) return "Stechen lohnt sich nicht: " + (trickPts ? "nur " + trickPts + " Punkte" : "keine Punkte") + " im Stich – den Trumpf für später sparen; " + give() + "." + close();
      if (after.includes(partner)) return cap(v(partner, "spielt", "spielst")) + " noch nach und kann den Stich holen – " + give() + "." + close();
      return "Übernehmen wäre möglich, aber " + v(after, "könnte", "könntest") + " noch höher gehen – " + give() + "." + close();
    }
    if (!canFollow && !tr) {
      if (sig.discards[p] === 0) return "Keine " + S(led) + " und kein lohnender Stich – erster Abwurf: " + S(suitOf(c)) + " verwerfen zeigt " + (partner === you ? "dir" : names[partner]) + " die schwache Farbe." + close();
      return "Keine " + S(led) + " – " + N(c) + " aus der schwächsten Farbe verwerfen, die guten Karten bleiben." + close();
    }
    if (after.includes(partner)) return cap(v(partner, "spielt", "spielst")) + " noch nach und kann den Stich vielleicht holen – " + give() + "." + close();
    return N(wCard) + " ist nicht zu schlagen – " + give() + (pts <= minPts ? ", so gehen kaum Punkte verloren." : ".") + close();
  }


  const api = {
    OBE, UNDE, ALL, suitOf, rankOf, team, points, isTrump, power, trickWinnerIdx, legalCards,
    findWeis, resolveWeis, findStoeck, multiplier, deal, shuffle, sortHand, evalTrump,
    botChooseTrump, explainPlay, explainPlayWords, explainTrump, cardName, rollout, sampleHands, makeRng, botPlay, botPlaySmart, botChooseTrumpSmart, inferVoids, signals, knownFromWeis, weisCards, scoreRound, applyScore, SEQ_NAME, TRUMP_STR,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.JassEngine = api;
})(typeof window !== "undefined" ? window : this);
