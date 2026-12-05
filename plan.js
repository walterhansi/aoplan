/* ao Plan – Planungslogik ohne Oberfläche.
   Plant jeden Tag die nächsten 7 Tage neu: Vorlage der Phase → feste Termine → Ferien →
   Tagesform → Nachholen → Regeln prüfen → Wetter. Läuft im Browser (window.AOPLAN) und in Node (Tests). */
(function (root) {
  'use strict';
  const DAY = 86400000;

  /* ---------- Datum (immer 'JJJJ-MM-TT', gerechnet in UTC, damit Sommerzeit nicht stört) ---------- */
  const s2d = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const d2s = (t) => new Date(t).toISOString().slice(0, 10);
  const add = (s, n) => d2s(s2d(s) + n * DAY);
  const wd = (s) => (new Date(s2d(s)).getUTCDay() + 6) % 7; // 0 = Montag … 6 = Sonntag
  const montag = (s) => add(s, -wd(s));
  const diff = (a, b) => Math.round((s2d(b) - s2d(a)) / DAY); // b − a in Tagen
  const heuteStr = () => { const n = new Date(); return d2s(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())); };
  const WT = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
  const WTK = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  const MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  const schoen = (s) => `${WT[wd(s)]}, ${+s.slice(8)}. ${MON[+s.slice(5, 7) - 1]}`;

  /* ---------- Regeln (aus regeln.json des Trainingshandbuchs, ohne persönliche Daten) ---------- */
  const REGELN = {
    maxHartInFolge: 2,
    nachholenTage: 3,
    nachholRang: ['K-A', 'K-B', 'L', 'R-L', 'R-G', 'KK-1', 'KK-2', 'V1'],
    maxLaeufeWoche: 2,
    minTageZwischenLaeufen: 2,
    kernWochen: 4,
    zonen: [
      { z: 'Z1', name: 'Regeneration', von: 0.5, bis: 0.6 }, { z: 'Z2', name: 'Grundlage', von: 0.6, bis: 0.7 },
      { z: 'Z3', name: 'Tempo', von: 0.7, bis: 0.8 }, { z: 'Z4', name: 'Schwelle', von: 0.8, bis: 0.9 },
      { z: 'Z5', name: 'Maximal', von: 0.9, bis: 1.0 }
    ],
    // Wochenvorlagen: je Wochentag (Mo…So) die Einheiten. 'L?' = Laufintervall nur in Laufwochen.
    vorlage: {
      P: [['TT'], ['L', 'K-A'], ['V1'], ['K-B'], ['TT'], ['SA'], ['FREI']],
      U: [['TT'], ['L?', 'K-A'], ['R-G'], ['V1'], ['K-B'], ['R-L'], ['SO']],
      R: [['TT'], ['R-G', 'KK-1'], ['R-G'], ['L?', 'V1'], ['R-G', 'KK-2'], ['R-L'], ['SO']]
    },
    // Kernphase (Woche 1–4): nur der Kern
    kernErsatz: { 'R-L': 'R-G' }
  };
  const PHASENAME = { P: 'Punktspielzeit', U: 'Übergang', R: 'Radsaison' };

  /* ---------- Einheiten ---------- */
  // k = Klasse: 3 hart, 2 mittel, 1 locker, 0 frei
  const E = {
    'K-A': { name: 'Kraft A', k: 3, min: 60, kraft: true, app: 'fitlog', rang: 'K-A', fitlog: 'Kraft A' },
    'K-B': { name: 'Kraft B', k: 3, min: 60, kraft: true, app: 'fitlog', rang: 'K-B', fitlog: 'Kraft B' },
    'KK-1': { name: 'Kraft kurz 1', k: 2, min: 20, kraft: true, app: 'fitlog', rang: 'KK-1', fitlog: 'Kraft kurz 1' },
    'KK-2': { name: 'Kraft kurz 2', k: 2, min: 20, kraft: true, app: 'fitlog', rang: 'KK-2', fitlog: 'Kraft kurz 2' },
    V1: { name: 'vitago 1', k: 2, min: 65, app: 'fitlog', rang: 'V1', fitlog: 'vitago 1' },
    TT: { name: 'Tischtennis', k: 3, min: 110, fix: true },
    TTF: { name: 'Rad oder Spinning (Halle zu)', k: 2, min: 60, wetter: true },
    PS: { name: 'Punktspiel', k: 3, min: 150, fix: true },
    L: { name: 'Laufintervall', k: 3, min: 40, lauf: true, app: 'puls', rang: 'L' },
    LL: { name: 'Lauf locker 6 km', k: 2, min: 45, lauf: true },
    LV: { name: 'Laufveranstaltung', k: 3, min: 75, lauf: true, fix: true },
    'R-G': { name: 'Radtour Grundlage', k: 2, min: 120, wetter: true, rang: 'R-G' },
    'R-L': { name: 'Lange Radtour', k: 3, min: 240, wetter: true, rang: 'R-L' },
    'R-Z1': { name: 'Rad ganz locker', k: 1, min: 60, wetter: true },
    'R-S': { name: 'Spinning', k: 2, min: 60, app: 'aospin' },
    Y: { name: 'Yin Yoga', k: 1, min: 40, app: 'downdog' },
    E: { name: 'Spaziergang', k: 1, min: 50 },
    SA: { name: 'Yin Yoga oder Spaziergang', k: 1, min: 50, app: 'downdog' },
    SO: { name: 'Locker: Yoga, Spaziergang oder Rad locker', k: 1, min: 60 },
    FREI: { name: 'Frei wählen', k: 0, min: 0 },
    // Testwoche (Woche 0)
    T_MESS: { name: 'Messen und Termine', k: 0, min: 20, test: true },
    T_ZONEN: { name: 'Pulszonen eintragen', k: 0, min: 10, test: true },
    T1: { name: 'Test Teil 1 (zu Hause)', k: 2, min: 30, test: true },
    T2: { name: 'Test Teil 2 (Studio)', k: 2, min: 25, test: true },
    T_KAL: { name: 'aospin-Kalibrierfahrt', k: 2, min: 40, test: true, app: 'aospin' },
    T3: { name: 'Lauftest Bankstrecke', k: 3, min: 40, test: true, lauf: true, app: 'puls' },
    T_ENDE: { name: 'Test 15 und Werte eintragen', k: 0, min: 10, test: true },
    ERHOLT: { name: 'Erholen', k: 1, min: 40 }
  };
  const TESTWOCHE = [['T_MESS', 'TT'], ['T_ZONEN', 'T1'], ['T2'], ['T_KAL'], ['TT'], ['T3'], ['T_ENDE']];

  const puls = (st, anteil, sport) => {
    const r = +st.ruhepuls || 0, hf = sport === 'rad' ? +st.hfmaxRad : +st.hfmaxLauf;
    return r && hf ? Math.round(r + anteil * (hf - r)) : null;
  };
  const zone = (st, z, sport) => {
    const i = REGELN.zonen.findIndex((x) => x.z === z), Z = REGELN.zonen[i];
    const a = puls(st, Z.von, sport), b = puls(st, Z.bis, sport);
    return a ? `${a + (i ? 1 : 0)}–${b}` : '';
  };
  const zoneBis = (st, z, sport) => { const Z = REGELN.zonen.find((x) => x.z === z); return puls(st, Z.bis, sport); };

  const LAUFSTUFE = {
    L1: '5 × 2 min zügig, dazwischen 2 min locker traben',
    L2: '4 × 3 min hart, dazwischen 2 min traben',
    L3: '4 × 4 min hart, dazwischen 3 min traben (nur nach Belastungs-EKG)',
    L4: 'Bankstrecke: Bank 2 → 3 zügig-gleichmäßig, 4 min traben, zurück zügig',
    L5: '2 × (8 × 30 s zügig / 30 s traben), 3 min Pause zwischen den Serien'
  };

  // Text und Anzeige einer Einheit im Zusammenhang
  function beschreibe(code, ctx) {
    const st = ctx.st, e = E[code] || { name: code, k: 1, min: 0 };
    const u = { code, name: e.name, k: e.k, min: e.min, app: e.app || null, text: '', hinweis: '' };
    const z2r = zone(st, 'Z2', 'rad'), z3l = zone(st, 'Z3', 'lauf'), z2l = zone(st, 'Z2', 'lauf');
    switch (code) {
      case 'K-A': case 'K-B':
        u.text = `Im Studio · FitLog-Plan „${e.fitlog}“ + Klappkarte · 3–4 Wiederholungen im Tank lassen.`;
        if (ctx.erstesMal) u.hinweis = 'Erstes Mal: 15 min mehr einplanen und leichte Gewichte suchen („3–4 wären noch gegangen“).';
        if (code === 'K-B' && ctx.halleZu) u.text += ' Danach 5 min Schnelligkeit: Split-Step und Seitschritte (statt Tischtennis).';
        break;
      case 'KK-1': case 'KK-2': u.text = `Im Keller, 20 min · FitLog-Plan „${e.fitlog}“ · gern direkt nach der Radtour.`; break;
      case 'V1': u.text = 'Im Gym · FitLog-Plan „vitago 1“ (wie gewohnt).'; break;
      case 'TT': u.text = `Verein · vorher 15–20 min Hallenprogramm (Stufe ${st.tthStufe || 1}) · Ellbogen-Start vor dem ersten Ball.`; break;
      case 'TTF': u.text = `Halle geschlossen. Bei Radwetter: Radtour 1–2 h ganz locker${z2r ? ` (Puls ${z2r})` : ''}. Sonst Spinning 60 min locker mit aospin.`; break;
      case 'PS': u.text = 'Punktspiel · vorher nur 10 min Hallenprogramm (Variante 1). Am nächsten Morgen Ellbogen prüfen.'; break;
      case 'L': {
        const s = st.laufstufe || 'L1';
        u.name = `Laufintervall ${s}`;
        u.text = `Bankstrecke: ${LAUFSTUFE[s] || LAUFSTUFE.L1}${s === 'L1' && z3l ? ` · Puls ${z3l}` : ''}. Stationen an den Bänken (Handbuch S. 22).`;
        if (ctx.doppeltag) u.hinweis = 'Vormittags laufen – Kraft frühestens 6 Stunden später.';
        break;
      }
      case 'LL': u.text = `7:00 Uhr, 6 km in etwa 45 min · Plaudertempo${z2l ? ` (Puls bis ${zoneBis(st, 'Z2', 'lauf')})` : ''}. Bei Knie gelb lieber spazieren.`; break;
      case 'LV': {
        const p = zoneBis(st, 'Z4', 'lauf');
        u.name = ctx.termin && ctx.termin.text ? ctx.termin.text : e.name;
        u.text = `Vorher 10 min einlaufen. Die ersten 3 km bewusst langsam, gleichmäßig laufen${p ? `, Puls höchstens ${p}` : ''}, kein Endspurt. Morgens Knie prüfen: gelb = nur locker oder mitgehen, rot = zuschauen.`;
        break;
      }
      case 'R-G': u.text = `Locker 1,5–3 h${z2r ? ` · Puls ${z2r} (Zone 2)` : ''} · Gelände je nach Richtung.`; break;
      case 'R-L': u.text = `3–5 h · überwiegend Zone 2${z2r ? ` (${z2r})` : ''} · alle 45 min aufstehen und dehnen.`; break;
      case 'R-Z1': u.text = 'Höchstens 1,5 h, ganz locker (Zone 1).'; break;
      case 'R-S': u.text = `Spinningrad zu Hause, 60 min locker mit aospin${z2r ? ` (Puls ${z2r})` : ''}.`; break;
      case 'Y': u.text = 'Yin Yoga mit Down Dog, 30–45 min.'; break;
      case 'E': u.text = '45–60 min spazieren gehen.'; break;
      case 'SA': u.text = 'Yin Yoga mit Down Dog oder 60 min spazieren. Bei Sonne auch ganz lockere Radtour.'; break;
      case 'SO': u.text = 'Yin Yoga, Spaziergang oder Rad ganz locker 1–1,5 h.'; break;
      case 'FREI': u.text = 'Wanderung, lockere Radtour bei Sonne oder Pause.'; break;
      case 'T_MESS': u.text = 'Morgens nüchtern wiegen und Umfänge messen (Test 2). Termine machen: Hausarzt (Kreuzbein, Knie, Belastungs-EKG, Blutwerte, Blutdruck, Knochendichte) und Physiotherapie.'; break;
      case 'T_ZONEN': u.text = 'Pulszonen in aospin und ao Puls eintragen (siehe Mehr → Pulszonen).'; break;
      case 'T1': u.text = 'Barfuß, nach 5 min Aufwärmen: Tests 3, 4, 7, 8, 9, 10, 14 (Handbuch S. 31). Werte unter Mehr → Tests eintragen.'; break;
      case 'T2': u.text = 'Tests 5, 6, 11, 12 (Handbuch S. 31). Danach locker trainieren wie bisher.'; break;
      case 'T_KAL': u.text = 'Kalibrierfahrt in aospin auf dem Spinningrad.'; break;
      case 'T3': u.text = 'Bis Bank 2 einlaufen, bis Bank 3 zügig-gleichmäßig (Puls am Ende 150–155). Zeit und Puls notieren, nach 1 min nochmal Puls.'; break;
      case 'T_ENDE': u.text = 'Test 15 (Schmerz der letzten 2 Wochen) und alle Testwerte unter Mehr → Tests eintragen.'; break;
      case 'ERHOLT': u.text = 'Heute nur Becken-Routine, Spaziergang oder Yin Yoga.'; break;
    }
    if (ctx.leicht) {
      u.k = Math.min(u.k, 2);
      u.name += ' (leichter)';
      u.hinweis = (u.hinweis ? u.hinweis + ' ' : '') + 'Tagesform gelb: nur 2 Sätze, 4–5 Wiederholungen im Tank, schmerzende Gelenke schonen (Spickzettel S. 2).';
    }
    return u;
  }

  /* ---------- Hilfen ---------- */
  function phaseVon(st, s) {
    if (st.phase && st.phase !== 'auto') return st.phase;
    const m = +s.slice(5, 7), t = +s.slice(8);
    if (m >= 11 || m <= 3 || (m === 4 && t <= 15)) return 'P';
    if (m >= 6 && m <= 9) return 'R';
    return 'U';
  }
  const inFerien = (st, s) => (st.ferien || []).some(([a, b]) => s >= a && s <= b);
  const termineAm = (data, s) => (data.termine || []).filter((t) => t.datum === s);
  const woche = (st, s) => (st.start ? Math.floor(diff(montag(st.start), s) / 7) : 99);

  function ampel(c) {
    if (!c) return null;
    let gelb = 0, rot = false;
    const teile = [];
    for (const [k, n] of [['isg', 'Kreuzbein'], ['knie', 'Knie'], ['ell', 'Ellbogen']]) {
      const v = c[k];
      if (v == null) continue;
      if (v > 5) { rot = true; teile.push(n + ' rot'); } else if (v >= 3) { gelb++; teile.push(n + ' gelb'); }
    }
    if (c.schlaf === 'schlecht') { gelb++; teile.push('schlecht geschlafen'); }
    if (c.krank) { rot = true; teile.push('krank'); }
    if (c.rpDelta != null) {
      if (c.rpDelta >= 10) { rot = true; teile.push('Ruhepuls stark erhöht'); } else if (c.rpDelta >= 6) { gelb++; teile.push('Ruhepuls erhöht'); }
    }
    const farbe = rot || gelb >= 2 ? 'rot' : gelb === 1 ? 'gelb' : 'gruen';
    return { farbe, teile };
  }

  /* ---------- Was ist an einem vergangenen Tag passiert? ---------- */
  // Rückmeldungen schlagen den Plan. Ohne Rückmeldung gilt der zuletzt gezeigte Plan als gemacht.
  function istTag(data, s) {
    const fb = (data.fb || {})[s] || {};
    const geplant = (data.snap || {})[s] || [];
    const codes = new Set(geplant);
    Object.keys(fb).forEach((c) => codes.add(c));
    const erledigt = [], aus = [];
    for (const c of codes) {
      const f = fb[c];
      if (f && f.status === 'aus') aus.push(c); else erledigt.push(c);
    }
    return { erledigt, aus };
  }
  const klasseVon = (codes) => codes.reduce((m, c) => Math.max(m, (E[c] || { k: 1 }).k), 0);
  const istLauf = (c) => !!(E[c] && E[c].lauf);
  const istKraft = (c) => !!(E[c] && E[c].kraft);

  /* ---------- Hauptfunktion ---------- */
  function planen(data, heute, wetter) {
    const st = data.settings || {};
    const H = 7;
    const tage = [];
    const queue = []; // {code, bis, grund}
    const hinweiseAll = [];

    // Vergangenheit: 7 Tage zurück (für Regeln: harte Tage in Folge, Läufe der Woche, Kraftabstand)
    const hist = [];
    for (let i = 7; i >= 1; i--) {
      const s = add(heute, -i);
      const t = istTag(data, s);
      hist.push({ datum: s, codes: t.erledigt, k: klasseVon(t.erledigt), aus: t.aus, past: true });
      // Ausgefallenes der letzten 3 Tage nachholen
      if (i <= REGELN.nachholenTage) for (const c of t.aus) if (E[c] && E[c].rang) queue.push({ code: c, bis: add(s, REGELN.nachholenTage), grund: `ausgefallen am ${WTK[wd(s)]}` });
    }

    // 1) Grundplan aus Vorlage, Testwoche, Terminen und Ferien
    for (let i = 0; i < H; i++) {
      const s = add(heute, i), w = woche(st, s), ph = phaseVon(st, s);
      const day = { datum: s, codes: [], fix: false, hinweise: [], blockHart: false, woche: w, phase: ph, termine: termineAm(data, s) };
      if (w < 0) {
        day.vorbereitung = true;
      } else if (w === 0) {
        day.codes = TESTWOCHE[wd(s)].slice();
        day.testwoche = true;
      } else {
        let v = REGELN.vorlage[ph][wd(s)].slice();
        const laufwoche = ph === 'P' || (w % 2 === 1);
        v = v.filter((c) => c !== 'L?' || laufwoche).map((c) => (c === 'L?' ? 'L' : c));
        if (w <= REGELN.kernWochen) v = v.map((c) => REGELN.kernErsatz[c] || c);
        day.codes = v;
      }
      const halleZu = inFerien(st, s) || day.termine.some((t) => t.art === 'kein_tt');
      day.halleZu = halleZu;
      if (halleZu && day.codes.includes('TT')) { day.codes = day.codes.map((c) => (c === 'TT' ? 'TTF' : c)); day.hinweise.push(inFerien(st, s) ? 'Schulferien – Halle geschlossen.' : 'Kein Tischtennis.'); }
      for (const t of day.termine) {
        if (t.art === 'punktspiel' || t.art === 'lauf') {
          const neu = t.art === 'punktspiel' ? 'PS' : 'LV';
          for (const c of day.codes) if (E[c] && E[c].rang) queue.push({ code: c, bis: add(s, REGELN.nachholenTage), grund: `verschoben wegen ${t.text || E[neu].name}` });
          day.codes = [neu]; day.fix = true; day.termin = t;
        } else if (t.art === 'ganztags') {
          for (const c of day.codes) if (E[c] && E[c].rang) queue.push({ code: c, bis: add(s, REGELN.nachholenTage), grund: `verschoben wegen ${t.text || 'Termin'}` });
          day.codes = []; day.fix = true; day.hinweise.push(`Termin: ${t.text || 'ganztägig'} – heute nur Becken-Routine.`);
        }
      }
      if (day.codes.some((c) => E[c] && E[c].fix)) day.fix = true;
      // Samstagslauf
      if (wd(s) === 5 && (data.saLauf || {})[s] && !day.fix) {
        day.codes = day.codes.filter((c) => !['SA', 'Y', 'E', 'SO', 'FREI'].includes(c));
        day.codes.push('LL'); day.saLauf = true;
      }
      tage.push(day);
    }

    // 2) Laufveranstaltung: 2 Tage davor nichts Hartes, Tag danach locker, kein Laufintervall in der Woche
    const lvTage = [];
    for (let i = -2; i < H + 3; i++) { const s = add(heute, i); if (termineAm(data, s).some((t) => t.art === 'lauf')) lvTage.push(s); }
    for (const lv of lvTage) {
      for (const day of tage) {
        const dd = diff(lv, day.datum);
        if (day.fix) continue;
        if (dd === -1 || dd === -2 || dd === 1) {
          day.blockHart = true;
          const hart = day.codes.filter((c) => (E[c] || {}).k === 3);
          for (const c of hart) if (E[c].rang && !(c === 'L' && montag(day.datum) === montag(lv))) queue.push({ code: c, bis: add(day.datum, 4), grund: 'verschoben wegen Laufveranstaltung' });
          day.codes = day.codes.filter((c) => (E[c] || {}).k !== 3);
          if (dd === 1 || dd === -1) {
            for (const c of day.codes) if ((E[c] || {}).k === 2 && E[c].rang) queue.push({ code: c, bis: add(day.datum, 3), grund: 'verschoben wegen Laufveranstaltung' });
            day.codes = day.codes.filter((c) => (E[c] || {}).k < 2);
            if (!day.codes.length) day.codes = ['E'];
          }
          if (dd === 1) day.hinweise.push('Tag nach dem Lauf: locker erholen, Knie prüfen.');
          if (dd < 0 && !day.codes.length) day.codes = ['E'];
          if (dd < 0) day.hinweise.push('Beine schonen für den Lauf.');
        }
        if (montag(day.datum) === montag(lv) && day.codes.includes('L')) { day.codes = day.codes.filter((c) => c !== 'L'); day.hinweise.push('Kein Laufintervall in der Woche mit dem Lauf.'); }
      }
    }

    // 3) Tagesform heute
    const check = (data.checks || {})[heute];
    const amp = ampel(check ? Object.assign({}, check, { rpDelta: rpDelta(data, heute) }) : null);
    const t0 = tage[0];
    t0.ampel = amp;
    if (amp && amp.farbe === 'rot' && !t0.vorbereitung) {
      for (const c of t0.codes) if (E[c] && E[c].rang) queue.push({ code: c, bis: add(heute, REGELN.nachholenTage), grund: 'Tagesform rot' });
      const fest = t0.codes.filter((c) => E[c] && E[c].fix);
      t0.codes = fest.concat(['ERHOLT']);
      if (fest.length) t0.hinweise.push('Tagesform rot: Termin nur, wenn es wirklich geht – sonst absagen.');
      t0.rot = true;
    } else if (amp && amp.farbe === 'gelb') {
      t0.leicht = true;
      t0.codes = t0.codes.map((c) => (c === 'L' ? 'R-S' : c === 'LL' ? 'E' : c));
      if (t0.codes.includes('R-S') && !t0.codes.includes('L')) t0.hinweise.push('Tagesform gelb: Spinning statt Laufen.');
    }

    // heute schon als ausgefallen gemeldet → ab morgen nachholen
    const fbHeute = (data.fb || {})[heute] || {};
    t0.ausgefallen = t0.codes.filter((c) => fbHeute[c] && fbHeute[c].status === 'aus');
    if (t0.ausgefallen.length) {
      t0.codes = t0.codes.filter((c) => !t0.ausgefallen.includes(c));
      for (const c of t0.ausgefallen) if (E[c] && E[c].rang) queue.push({ code: c, bis: add(heute, REGELN.nachholenTage), grund: 'heute ausgefallen', nichtHeute: true });
    }

    const entfallen = [];
    reparieren(hist, tage, entfallen);

    // 4) Nachholen
    const erledigtWoche = new Set();
    for (const h of hist) if (montag(h.datum) === montag(heute)) h.codes.forEach((c) => erledigtWoche.add(c));
    queue.sort((a, b) => REGELN.nachholRang.indexOf(rang(a.code)) - REGELN.nachholRang.indexOf(rang(b.code)));
    const nachgeholt = [];
    for (const q of queue) {
      let ok = false;
      for (let i = 0; i < H && !ok; i++) {
        const day = tage[i];
        if (day.datum > q.bis || day.fix || day.vorbereitung || day.testwoche) continue;
        if (i === 0 && (t0.rot || q.grund === 'Tagesform rot' || q.nichtHeute || t0.codes.some((c) => fbHeute[c] && fbHeute[c].status !== 'aus'))) continue;
        if (day.codes.includes(q.code) || day.codes.some((c) => E[c] && E[c].rang && REGELN.nachholRang.indexOf(rang(c)) <= REGELN.nachholRang.indexOf(rang(q.code)))) continue;
        if ((E[q.code].k === 3) && day.blockHart) continue;
        const alt = day.codes, f0 = fehler(hist, tage);
        day.codes = [q.code];
        if (fehler(hist, tage) <= f0) {
          ok = true; nachgeholt.push(Object.assign({ datum: day.datum }, q)); day.hinweise.push(`${E[q.code].name} nachgeholt (${q.grund}).`);
          for (const c of alt) if (E[c] && E[c].rang) queue.push({ code: c, bis: add(day.datum, REGELN.nachholenTage), grund: `verdrängt am ${WTK[wd(day.datum)]}`, nichtHeute: true });
        }
        else day.codes = alt;
      }
      if (!ok) entfallen.push(q);
    }

    // 5) Regeln prüfen und reparieren (nie mehr als 2 harte Tage in Folge usw.)
    reparieren(hist, tage, entfallen);

    // 6) Wetter: Radtage nur bei Radwetter, sonst tauschen oder Spinning
    if (wetter) wetterAnpassen(hist, tage, wetter);

    // 7) Ausgeben
    const kraftJe = {};
    for (const s of Object.keys(data.fb || {})) for (const c of Object.keys(data.fb[s])) if (data.fb[s][c].status !== 'aus') kraftJe[c] = true;
    for (const day of tage) {
      const doppel = day.codes.includes('L') && day.codes.some(istKraft);
      day.einheiten = day.codes.map((c) => beschreibe(c, {
        st, erstesMal: istKraft(c) && !kraftJe[c] && !(data.fitlogPlaene || {})[c], halleZu: day.halleZu, doppeltag: doppel && c === 'L',
        termin: day.termin, leicht: day === t0 && t0.leicht && (E[c] || {}).k === 3 && !(E[c] || {}).fix
      }));
      day.k = day.einheiten.reduce((m, u) => Math.max(m, u.k), 0);
      day.klasse = ['frei', 'locker', 'mittel', 'hart'][day.k];
      day.wetterTag = wetter ? wetter[day.datum] || null : null;
    }
    t0.ausEinheiten = (t0.ausgefallen || []).map((c) => beschreibe(c, { st, termin: t0.termin }));
    for (const e of entfallen) hinweiseAll.push(`${E[e.code].name} entfällt diese Woche (${e.grund}) – kein Nachholen möglich, ohne die Regeln zu brechen.`);
    return { heute, tage, hist, nachgeholt, entfallen, hinweise: hinweiseAll, ampel: amp };
  }

  const rang = (c) => (E[c] && E[c].rang) || c;

  function rpDelta(data, heute) {
    const c = (data.checks || {})[heute];
    if (!c || !c.rp) return null;
    const werte = [];
    for (let i = 1; i <= 28; i++) { const x = (data.checks || {})[add(heute, -i)]; if (x && x.rp) werte.push(+x.rp); }
    if (werte.length < 5) return null;
    werte.sort((a, b) => a - b);
    const med = werte[Math.floor(werte.length / 2)];
    return +c.rp - med;
  }

  // Regeln für die Folge aus Vergangenheit + Plan: Anzahl der Verstöße (0 = alles in Ordnung).
  // Verstöße, an denen nur Vergangenes oder feste Termine beteiligt sind, zählen nicht – daran lässt sich nichts ändern.
  function fehler(hist, tage) {
    const n0 = hist.length;
    const folge = hist.map((h) => ({ datum: h.datum, codes: h.codes, fest: true })).concat(tage.map((t) => ({ datum: t.datum, codes: t.codes, block: t.blockHart, fest: !!t.fix })));
    let f = 0, lauf = 0;
    for (let i = 0; i < folge.length; i++) {
      const k = klasseVon(folge[i].codes);
      lauf = k === 3 ? lauf + 1 : 0;
      if (lauf > REGELN.maxHartInFolge && i >= n0 && !folge.slice(i - lauf + 1, i + 1).every((x) => x.fest)) f++;
      if (folge[i].block && !folge[i].fest && k === 3) f++;
      if (i >= n0 && i > 0 && folge[i].codes.some((c) => (E[c] || {}).k === 3 && istKraft(c)) && folge[i - 1].codes.some((c) => (E[c] || {}).k === 3 && istKraft(c))) f++;
    }
    const laufIdx = folge.map((x, i) => (x.codes.some(istLauf) ? i : -1)).filter((i) => i >= 0);
    for (let j = 1; j < laufIdx.length; j++) {
      const a = folge[laufIdx[j - 1]], b = folge[laufIdx[j]];
      if (laufIdx[j] >= n0 && diff(a.datum, b.datum) <= REGELN.minTageZwischenLaeufen && !(a.fest && b.fest)) f++;
    }
    const jeWoche = {};
    for (const i of laufIdx) { const m = montag(folge[i].datum); (jeWoche[m] = jeWoche[m] || []).push(folge[i]); }
    for (const [m, xs] of Object.entries(jeWoche)) if (xs.length > REGELN.maxLaeufeWoche && add(m, 6) >= tage[0].datum && !xs.every((x) => x.fest)) f += xs.length - REGELN.maxLaeufeWoche;
    return f;
  }
  const gueltig = (hist, tage) => fehler(hist, tage) === 0;
  const veraenderbar = (t) => !t.fix && !t.testwoche && !t.vorbereitung;

  // Örtliche Suche: Tage tauschen, bis die Regeln eingehalten sind; notfalls die unwichtigste Einheit streichen.
  function reparieren(hist, tage, entfallen) {
    let f = fehler(hist, tage);
    for (let runde = 0; runde < 20 && f > 0; runde++) {
      let best = null;
      for (let i = 0; i < tage.length; i++) for (let j = i + 1; j < tage.length; j++) {
        const a = tage[i], b = tage[j];
        if (!veraenderbar(a) || !veraenderbar(b) || a.codes.join() === b.codes.join()) continue;
        if (a === tage[0] && a.rot) continue;
        [a.codes, b.codes] = [b.codes, a.codes];
        const g = fehler(hist, tage);
        [a.codes, b.codes] = [b.codes, a.codes];
        if (g < f && (!best || g < best.g || (g === best.g && j - i < best.j - best.i))) best = { i, j, g };
      }
      if (best) {
        const a = tage[best.i], b = tage[best.j];
        [a.codes, b.codes] = [b.codes, a.codes];
        for (const [x, y] of [[a, b], [b, a]]) if (x.codes.some((c) => E[c] && E[c].rang)) x.hinweise.push(`Vom ${WTK[wd(y.datum)]} hierher verschoben (Regeln: nie 3 harte Tage in Folge, Kraft nicht an zwei Tagen hintereinander, Läufe mit Abstand).`);
        f = best.g;
        continue;
      }
      // Streichen: unwichtigste Einheit zuerst (Rangfolge von hinten), die die Verstöße verringert
      let gestrichen = false;
      const kandidaten = [];
      tage.forEach((t, i) => { if (veraenderbar(t)) t.codes.forEach((c) => { if ((E[c] || {}).k >= 2) kandidaten.push({ i, c }); }); });
      kandidaten.sort((x, y) => REGELN.nachholRang.indexOf(rang(y.c)) - REGELN.nachholRang.indexOf(rang(x.c)));
      for (const { i, c } of kandidaten) {
        const t = tage[i], alt = t.codes;
        t.codes = t.codes.filter((x) => x !== c);
        if (!t.codes.length) t.codes = ['E'];
        const g = fehler(hist, tage);
        if (g < f) { f = g; gestrichen = true; entfallen.push({ code: c, grund: `Regeln, ${WTK[wd(t.datum)]}` }); break; }
        t.codes = alt;
      }
      if (!gestrichen) {
        // ganzen Tag entlasten (z. B. Laufintervall + Kraft am Doppeltag)
        for (let i = tage.length - 1; i >= 0 && !gestrichen; i--) {
          const t = tage[i];
          if (!veraenderbar(t) || klasseVon(t.codes) < 3) continue;
          const alt = t.codes;
          t.codes = ['E'];
          const g = fehler(hist, tage);
          if (g < f) { f = g; gestrichen = true; alt.forEach((c) => { if ((E[c] || {}).k >= 2) entfallen.push({ code: c, grund: `Regeln, ${WTK[wd(t.datum)]}` }); }); }
          else t.codes = alt;
        }
      }
      if (!gestrichen) break;
    }
  }

  function radwetterOk(w) { return w && w.ampel !== 'rot'; }

  function wetterAnpassen(hist, tage, wetter) {
    for (let i = 0; i < tage.length; i++) {
      const day = tage[i];
      const w = wetter[day.datum];
      if (!w || day.testwoche) continue;
      const rad = day.codes.filter((c) => (E[c] || {}).wetter);
      if (!rad.length || radwetterOk(w)) continue;
      // Tauschen mit späterem Tag ohne Radeinheit, der Radwetter hat
      let getauscht = false;
      if (rad.some((c) => c === 'R-G' || c === 'R-L')) {
        for (let j = i + 1; j < tage.length && !getauscht; j++) {
          const o = tage[j];
          if (o.fix || o.testwoche || !radwetterOk(wetter[o.datum]) || o.codes.some((c) => (E[c] || {}).wetter) || !o.codes.some((c) => c === 'V1' || istKraft(c))) continue;
          const a = day.codes, b = o.codes;
          day.codes = b; o.codes = a;
          if (gueltig(hist, tage)) { getauscht = true; o.hinweise.push(`Radtour vom ${WTK[wd(day.datum)]} hierher getauscht – dort schlechtes Radwetter.`); }
          else { day.codes = a; o.codes = b; }
        }
      }
      if (!getauscht) {
        day.codes = day.codes.map((c) => (c === 'R-G' || c === 'R-L' || c === 'TTF' ? 'R-S' : c === 'R-Z1' ? 'E' : c));
        day.hinweise.push('Kein Radwetter – Spinning zu Hause.');
      }
    }
  }

  /* ---------- Belastungskonto: Anstrengung × Minuten ---------- */
  function belastung(data, heute) {
    const wochen = [];
    for (let w = 4; w >= 0; w--) {
      const m = add(montag(heute), -7 * w);
      let sum = 0;
      for (let i = 0; i < 7; i++) {
        const s = add(m, i), fb = (data.fb || {})[s] || {};
        for (const f of Object.values(fb)) if (f.status !== 'aus' && f.rpe && f.min) sum += f.rpe * f.min;
      }
      wochen.push({ montag: m, last: sum });
    }
    const vor = wochen.slice(0, 4).map((x) => x.last).filter((x) => x > 0);
    const mittel = vor.length ? vor.reduce((a, b) => a + b, 0) / vor.length : 0;
    const akt = wochen[4].last;
    const quote = mittel ? akt / mittel : null;
    const farbe = quote == null ? null : quote < 0.8 ? 'blau' : quote <= 1.3 ? 'gruen' : quote <= 1.5 ? 'gelb' : 'rot';
    return { wochen, mittel, akt, quote, farbe };
  }

  /* ---------- Wetter von Open-Meteo zu einer Tagesampel (Grenzen wie radlwetter) ---------- */
  function wetterAmpel(t) {
    // t: {regenMm, regenProz, windMax, tempMax}
    if (t.regenMm >= 1 || t.regenProz >= 60 || t.windMax >= 35 || t.tempMax < 5) return 'rot';
    if (t.regenMm >= 0.1 || t.regenProz >= 30 || t.windMax >= 25 || t.tempMax < 10) return 'gelb';
    return 'gruen';
  }

  const api = { REGELN, E, PHASENAME, planen, beschreibe, ampel, belastung, wetterAmpel, phaseVon, woche, zone, puls, istTag,
    datum: { add, wd, montag, diff, heuteStr, schoen, WT, WTK, MON, s2d, d2s } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.AOPLAN = api;
})(typeof window !== 'undefined' ? window : globalThis);
