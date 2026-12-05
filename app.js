/* ao Plan – Oberfläche, Speicher, Abgleich, Wetter, FitLog-Anbindung. */
(function () {
  'use strict';
  const P = window.AOPLAN, D = P.datum;
  const VERSION = '0.1.0';
  const KEY = 'aoplan_data', WKEY = 'aoplan_wetter', SKEY = 'aoplan_sync';
  const DATEI = 'planer/daten.json';
  const APPS = {
    fitlog: { name: 'FitLog', url: 'https://walterhansi.github.io/fitlog/' },
    aospin: { name: 'aospin', url: 'https://walterhansi.github.io/aospin/' },
    puls: { name: 'ao Puls', url: 'https://walterhansi.github.io/intervals/' },
    basementbox: { name: 'basementBOX', url: 'https://walterhansi.github.io/basementbox/' },
    timer: { name: 'timer', url: 'https://walterhansi.github.io/timer/' },
    radlwetter: { name: 'radlwetter', url: 'https://walterhansi.github.io/radlwetter/' },
    downdog: { name: 'Down Dog', url: 'https://www.downdogapp.com/' },
    icu: { name: 'intervals.icu', url: 'https://intervals.icu/' }
  };
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const now = () => Date.now();

  /* ================= Speicher ================= */
  function leer() {
    return { app: 'ao-plan', schema: 1, settings: { t: 0, phase: 'auto', laufstufe: 'L1', tthStufe: 1, ferien: [] },
      checks: {}, fb: {}, br: {}, snacks: {}, saLauf: {}, gewicht: {}, tests: {}, snap: {}, termine: [], aufgaben: [], updatedAt: 0 };
  }
  function laden() { try { const d = JSON.parse(localStorage.getItem(KEY) || 'null'); return d ? Object.assign(leer(), d) : leer(); } catch (e) { return leer(); } }
  let db = laden();
  function speichern(sync = true) {
    db.updatedAt = now();
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { toast('Speichern fehlgeschlagen: ' + e.message, true); }
    if (sync) syncSpaeter();
  }

  /* ================= Zusammenführen (Handy + PC) ================= */
  // Jeder Eintrag trägt t (Zeitpunkt der Änderung). Der neuere gewinnt.
  function neuer(a, b) { if (!a) return b; if (!b) return a; return (b.t || 0) > (a.t || 0) ? b : a; }
  function mergeMap(a = {}, b = {}) { const r = Object.assign({}, a); for (const k of Object.keys(b)) r[k] = neuer(a[k], b[k]); return r; }
  function mergeMap2(a = {}, b = {}) { const r = {}; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) r[k] = mergeMap(a[k], b[k]); return r; }
  function mergeListe(a = [], b = []) { const m = {}; for (const x of a.concat(b)) m[x.id] = neuer(m[x.id], x); return Object.values(m); }
  function zusammen(a, b) {
    return Object.assign(leer(), {
      settings: neuer(a.settings, b.settings), checks: mergeMap(a.checks, b.checks), fb: mergeMap2(a.fb, b.fb),
      br: mergeMap(a.br, b.br), snacks: mergeMap(a.snacks, b.snacks), saLauf: mergeMap(a.saLauf, b.saLauf),
      gewicht: mergeMap(a.gewicht, b.gewicht), tests: mergeMap(a.tests, b.tests), snap: mergeMap(a.snap, b.snap),
      termine: mergeListe(a.termine, b.termine), aufgaben: mergeListe(a.aufgaben, b.aufgaben), updatedAt: Math.max(a.updatedAt || 0, b.updatedAt || 0)
    });
  }
  // Für die Planung: Werte ohne Zeitstempel-Hülle
  function planDaten() {
    const plain = (m) => { const r = {}; for (const [k, v] of Object.entries(m || {})) if (v && !v.weg) r[k] = v.v !== undefined ? v.v : v; return r; };
    const snap = {}; for (const [k, v] of Object.entries(db.snap)) snap[k] = v.codes;
    const fb = {}; for (const [s, m] of Object.entries(db.fb)) { fb[s] = {}; for (const [c, f] of Object.entries(m)) if (!f.weg) fb[s][c] = f; }
    return { settings: db.settings, checks: db.checks, fb, snap, saLauf: plain(db.saLauf), termine: db.termine.filter((t) => !t.weg) };
  }

  /* ================= FitLog: erledigte Krafteinheiten automatisch übernehmen ================= */
  const PLAN_CODE = {}; for (const [c, e] of Object.entries(P.E)) if (e.fitlog) PLAN_CODE[e.fitlog.toLowerCase()] = c;
  function lokalDatum(ms) { const d = new Date(ms); return D.d2s(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); }
  function fitlogWorkouts(liste) {
    let neu = 0;
    for (const w of liste || []) {
      const code = PLAN_CODE[String(w.planName || w.title || '').toLowerCase().trim()];
      if (!code || !w.start) continue;
      const s = lokalDatum(w.start);
      db.fb[s] = db.fb[s] || {};
      const f = db.fb[s][code];
      if (f && (f.src !== 'fitlog' || f.wid === w.id)) continue;
      db.fb[s][code] = { status: 'ok', min: w.durationMin || P.E[code].min, rpe: f ? f.rpe : null, src: 'fitlog', wid: w.id, t: w.updatedAt || now() };
      neu++;
    }
    return neu;
  }
  function fitlogLokal() {
    try { const d = JSON.parse(localStorage.getItem('aofl_data') || 'null'); return d ? fitlogWorkouts(d.workouts) : 0; } catch (e) { return 0; }
  }

  /* ================= Abgleich über GitHub (Ordner planer/ im privaten FitLog-Repository) ================= */
  function syncCfg() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(SKEY) || 'null'); } catch (e) { s = null; }
    if (s && s.repo && s.token) return s;
    try { const fl = JSON.parse(localStorage.getItem('aofl_sync') || 'null'); if (fl && fl.repo && fl.token) return { repo: fl.repo, token: fl.token, vonFitlog: true }; } catch (e) { /* egal */ }
    return null;
  }
  let syncZustand = { lauf: false, zuletzt: null, fehler: null };
  function b64ToText(b64) { const bin = atob(String(b64).replace(/\s/g, '')); const by = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) by[i] = bin.charCodeAt(i); return new TextDecoder().decode(by); }
  function textToB64(s) { const by = new TextEncoder().encode(s); let bin = ''; for (let i = 0; i < by.length; i += 0x8000) bin += String.fromCharCode.apply(null, by.subarray(i, i + 0x8000)); return btoa(bin); }
  async function gh(cfg, path, o = {}) {
    const res = await fetch('https://api.github.com' + path, {
      method: o.method || 'GET', cache: 'no-store',
      headers: Object.assign({ Authorization: 'Bearer ' + cfg.token, Accept: 'application/vnd.github+json' }, o.body ? { 'Content-Type': 'application/json' } : {}),
      body: o.body ? JSON.stringify(o.body) : undefined
    });
    if (o.allow && o.allow.includes(res.status)) return { fehlt: res.status };
    if (!res.ok) {
      let m = ''; try { m = (await res.json()).message || ''; } catch (e) { /* egal */ }
      if (res.status === 401) throw new Error('GitHub lehnt den Schlüssel ab (abgelaufen oder falsch).');
      if (res.status === 404) throw new Error('Ablage nicht gefunden.');
      throw new Error(`GitHub-Fehler ${res.status} ${m}`);
    }
    return res.json();
  }
  async function syncJetzt(still) {
    const cfg = syncCfg();
    if (!cfg) { zeigeSync(); return; }
    if (!navigator.onLine) { syncZustand.fehler = 'offline'; zeigeSync(); return; }
    if (syncZustand.lauf) return;
    syncZustand.lauf = true; zeigeSync();
    try {
      for (let versuch = 0; versuch < 3; versuch++) {
        const r = await gh(cfg, `/repos/${cfg.repo}/contents/${DATEI}`, { allow: [404] });
        let sha = null;
        if (!r.fehlt) { sha = r.sha; db = zusammen(db, JSON.parse(b64ToText(r.content))); }
        // Krafteinheiten der anderen Geräte aus FitLog (geraete/*.json)
        try {
          const dir = await gh(cfg, `/repos/${cfg.repo}/contents/geraete`, { allow: [404] });
          if (Array.isArray(dir)) for (const f of dir) {
            if (!f.name.endsWith('.json') || f.size > 900000) continue;
            const x = await gh(cfg, `/repos/${cfg.repo}/contents/geraete/${f.name}`);
            fitlogWorkouts((JSON.parse(b64ToText(x.content)) || {}).workouts);
          }
        } catch (e) { /* FitLog-Daten sind ein Zusatz */ }
        fitlogLokal();
        const inhalt = JSON.stringify(Object.assign({}, db, { exportedAt: now(), version: VERSION }), null, 1);
        if (r.fehlt || b64ToText(r.content) !== inhalt) {
          const put = await gh(cfg, `/repos/${cfg.repo}/contents/${DATEI}`, { method: 'PUT', allow: [409, 422],
            body: Object.assign({ message: 'ao Plan: Daten', content: textToB64(inhalt) }, sha ? { sha } : {}) });
          if (put.fehlt) continue; // jemand anderes war schneller → neu holen und zusammenführen
        }
        break;
      }
      speichern(false);
      syncZustand.zuletzt = now(); syncZustand.fehler = null;
      if (!still) toast('Abgeglichen.');
      render();
    } catch (e) {
      syncZustand.fehler = e.message;
      if (!still) toast(e.message, true);
    } finally { syncZustand.lauf = false; zeigeSync(); }
  }
  let syncTimer = null;
  function syncSpaeter() { clearTimeout(syncTimer); if (syncCfg()) syncTimer = setTimeout(() => syncJetzt(true), 2500); }
  function zeigeSync() {
    const el = $('#syncStatus'); const cfg = syncCfg();
    if (!cfg) { el.textContent = 'nur dieses Gerät'; return; }
    if (syncZustand.lauf) el.textContent = '⟳ gleicht ab …';
    else if (syncZustand.fehler === 'offline') el.textContent = 'offline';
    else if (syncZustand.fehler) el.textContent = '⚠ Abgleich';
    else if (syncZustand.zuletzt) el.textContent = '✓ ' + new Date(syncZustand.zuletzt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    else el.textContent = '⟳';
  }

  /* ================= Wetter (Open-Meteo, Tageswerte, Grenzen wie radlwetter) ================= */
  let wetter = null;
  try { const w = JSON.parse(localStorage.getItem(WKEY) || 'null'); if (w && now() - w.t < 6 * 3600000) wetter = w.tage; } catch (e) { /* egal */ }
  async function wetterHolen() {
    const o = db.settings.ort;
    if (!o || !o.lat || !navigator.onLine) return;
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${o.lat}&longitude=${o.lon}&daily=precipitation_sum,precipitation_probability_max,wind_speed_10m_max,temperature_2m_max,weather_code&timezone=Europe%2FBerlin&forecast_days=8`;
      const r = await (await fetch(url)).json();
      const tage = {};
      r.daily.time.forEach((s, i) => {
        const t = { regenMm: r.daily.precipitation_sum[i] || 0, regenProz: r.daily.precipitation_probability_max[i] || 0, windMax: r.daily.wind_speed_10m_max[i] || 0, tempMax: r.daily.temperature_2m_max[i] };
        tage[s] = Object.assign(t, { ampel: P.wetterAmpel(t) });
      });
      wetter = tage;
      localStorage.setItem(WKEY, JSON.stringify({ t: now(), tage }));
      render();
    } catch (e) { /* ohne Wetter weiter */ }
  }

  /* ================= Hilfen ================= */
  let tab = 'heute', offenTag = null, checkOffen = false;
  function toast(t, fehler) { const el = $('#toast'); el.textContent = t; el.className = 'toast' + (fehler ? ' fehler' : ''); el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), fehler ? 6000 : 2200); }
  // ?heute=JJJJ-MM-TT nur zum Ausprobieren eines anderen Tages
  const TESTTAG = (location.search.match(/heute=(\d{4}-\d\d-\d\d)/) || [])[1];
  const heute = () => TESTTAG || D.heuteStr();
  const neueId = () => Math.random().toString(36).slice(2, 10) + now().toString(36);
  function wocheText(s) {
    const w = P.woche(db.settings, s);
    if (!db.settings.start) return '';
    if (w < 0) return 'Vorbereitung';
    if (w === 0) return 'Woche 0 · Testwoche';
    if (w <= 4) return `Woche ${w} · Startphase`;
    return `Woche ${w}`;
  }
  const appLink = (k) => (APPS[k] ? `<a class="btn hell klein" href="${APPS[k].url}" target="_blank" rel="noopener">${esc(APPS[k].name)} öffnen</a>` : '');
  const marke = (k) => `<span class="marke ${['frei', 'locker', 'mittel', 'hart'][k]}">${['frei', 'locker', 'mittel', 'hart'][k]}</span>`;
  const wetterMarke = (w) => (w ? `<span class="wetter ${w.ampel}" title="Regen ${w.regenMm} mm · ${w.regenProz} % · Wind ${Math.round(w.windMax)} km/h">${w.ampel === 'gruen' ? 'Radwetter' : w.ampel === 'gelb' ? 'Rad mäßig' : 'kein Radwetter'} · ${Math.round(w.tempMax)}°</span>` : '');

  function plan() {
    const p = P.planen(planDaten(), heute(), wetter);
    // heutigen Plan merken: so weiß die App morgen, was geplant war
    const c0 = p.tage[0].codes;
    const alt = db.snap[heute()];
    if (!alt || alt.codes.join() !== c0.join()) { db.snap[heute()] = { codes: c0.slice(), t: now() }; speichern(false); }
    return p;
  }

  /* ================= Ansicht: Heute ================= */
  function viewHeute() {
    const s = heute(), p = plan(), t0 = p.tage[0], st = db.settings;
    let h = `<h1>${esc(D.schoen(s))}</h1><div class="unter">${esc(wocheText(s))}${st.start ? ' · ' : ''}${esc(P.PHASENAME[t0.phase])}</div>`;
    if (!st.start || !st.ruhepuls) h += `<div class="karte warn"><h2>Noch nicht eingerichtet</h2><p>Die App braucht deine Grundwerte. Am einfachsten: <b>Abgleich</b> antippen – dann holt sie alles aus deiner Ablage.</p>
      <div class="zeile"><button class="btn" data-a="sync-jetzt">Abgleich</button><button class="btn grau" data-tab="mehr">Selbst eintragen</button></div></div>`;
    h += checkKarte(s, t0);
    // Aufgaben
    const auf = db.aufgaben.filter((a) => !a.weg && a.datum <= s && (!a.erledigt || a.erledigt === s)).sort((a, b) => (a.datum < b.datum ? -1 : 1));
    if (auf.length) h += `<div class="karte akzent"><h2>Aufgaben</h2>${auf.map((a) => `<label class="check" style="margin-bottom:8px"><input type="checkbox" data-c="aufgabe" data-id="${a.id}" ${a.erledigt ? 'checked' : ''}><span>${esc(a.text)}${a.datum < s ? ` <span class="klein">(seit ${D.WTK[D.wd(a.datum)]})</span>` : ''}</span></label>`).join('')}</div>`;
    // Termine heute
    for (const tm of planDaten().termine.filter((x) => x.datum === s && x.art === 'notiz')) h += `<div class="karte"><b>Notiz:</b> ${esc(tm.text)}</div>`;
    // Einheiten
    if (t0.vorbereitung) h += `<div class="karte"><h2>Heute kein Training nach Plan</h2><p class="klein">Der Plan beginnt am ${esc(D.schoen(D.montag(st.start)))} mit der Testwoche. Bis dahin: Aufgaben erledigen und locker bewegen.</p></div>`;
    for (const u of t0.einheiten.concat(t0.ausEinheiten || [])) h += einheitKarte(s, u, t0);
    const geplant = new Set(t0.einheiten.concat(t0.ausEinheiten || []).map((u) => u.code));
    const extra = Object.entries(db.fb[s] || {}).filter(([c, f]) => !geplant.has(c) && !f.weg && f.status !== 'aus');
    if (extra.length) h += `<div class="karte"><b>Zusätzlich gemacht:</b> ${extra.map(([c, f]) => `${esc((P.E[c] || { name: c }).name)} (${f.min || '?'} min${f.rpe ? ', Anstrengung ' + f.rpe : ''})`).join(' · ')}</div>`;
    for (const x of t0.hinweise) h += `<div class="hinweis">${esc(x)}</div>`;
    for (const x of p.hinweise) h += `<div class="hinweis">${esc(x)}</div>`;
    // Becken-Routine und Snacks
    const br = db.br[s], sn = (db.snacks[s] || {}).v || 0;
    h += `<div class="karte einheit k1"><h2>Becken-Routine ${marke(1)}</h2><p class="klein">10 min, Matte (Handbuch S. 18). An vollen Tagen die Kurzform: Übungen 2, 4, 6, 8.</p>
      <div class="zeile raum"><label class="check"><input type="checkbox" data-c="br" ${br && br.v ? 'checked' : ''}><span>Heute gemacht</span></label>${appLink('basementbox')}</div>
      <div class="rueck zeile raum"><span>Bewegungs-Snacks nach dem Sitzen</span><span class="zaehler"><button class="btn grau klein" data-a="snack" data-d="-1">−</button><b>${sn}</b><button class="btn grau klein" data-a="snack" data-d="1">+</button></span></div></div>`;
    // Samstagslauf morgen / heute
    const sa = D.wd(s) === 4 ? D.add(s, 1) : D.wd(s) === 5 ? s : null;
    if (sa && P.woche(st, sa) >= 1) {
      const an = ((db.saLauf[sa] || {}).v) === true;
      h += `<div class="karte"><label class="check"><input type="checkbox" data-c="salauf" data-d="${sa}" ${an ? 'checked' : ''}><span>${sa === s ? 'Heute' : 'Morgen (Samstag)'} 7:00 Uhr <b>6 km locker laufen</b></span></label></div>`;
    }
    // Sonntag: Gewicht
    if (D.wd(s) === 6) {
      const g = db.gewicht[s];
      h += `<div class="karte"><h2>Wochencheck: Gewicht</h2><div class="zeile"><input type="number" step="0.1" inputmode="decimal" class="kurz" id="gewicht" value="${g ? g.v : ''}" placeholder="kg"><button class="btn" data-a="gewicht">Speichern</button></div></div>`;
    }
    h += `<button class="btn grau voll" data-a="extra">+ Etwas anderes gemacht</button>`;
    return h;
  }

  function checkKarte(s, t0) {
    const c = db.checks[s];
    const amp = t0.ampel;
    if (c && !checkOffen) {
      const f = amp ? amp.farbe : 'gruen';
      const txt = { gruen: 'Alles grün – Plan wie vorgesehen.', gelb: 'Gelb – heute leichter: harte Einheit wird mittel.', rot: 'Rot – heute nur erholen. Ausgefallenes wird nachgeholt.' }[f];
      return `<div class="karte ${f === 'rot' ? 'rot' : f === 'gelb' ? 'warn' : 'akzent'}"><div class="zeile raum"><div class="ampel"><span class="punkt ${f}"></span><div><b>${txt}</b>${amp && amp.teile.length ? `<div class="klein">${esc(amp.teile.join(' · '))}</div>` : ''}</div></div><button class="btn grau klein" data-a="check-aendern">ändern</button></div></div>`;
    }
    const v = c || {};
    const skala = (k) => `<div class="skala">${Array.from({ length: 11 }, (_, i) => `<button data-a="check-wert" data-k="${k}" data-v="${i}" class="${i <= 2 ? 'g' : i <= 5 ? 'y' : 'r'} ${v[k] === i ? 'on' : ''}">${i}</button>`).join('')}</div>`;
    const ent = entwurf;
    return `<div class="karte akzent"><h2>Morgen-Check</h2><p class="klein">Wie stark ist der Schmerz gerade? 0 = keiner, 10 = sehr stark.</p>
      <div class="lab">Kreuzbein</div>${skala('isg')}<div class="lab">Knie links</div>${skala('knie')}<div class="lab">Ellbogen rechts</div>${skala('ell')}
      <div class="lab">Schlaf</div><div class="wahl">${['gut', 'mittel', 'schlecht'].map((x) => `<button data-a="check-wert" data-k="schlaf" data-v="${x}" class="${v.schlaf === x ? 'on' : ''}">${x}</button>`).join('')}</div>
      <div class="zeile raum" style="margin-bottom:10px"><label class="check"><input type="checkbox" data-c="krank" ${v.krank ? 'checked' : ''}><span>krank / Fieber</span></label>
      <span class="zeile"><span class="klein">Ruhepuls</span><input type="number" inputmode="numeric" class="kurz" id="rp" value="${v.rp || ''}" placeholder="optional"></span></div>
      <button class="btn voll" data-a="check-fertig" ${ent.isg == null && v.isg == null ? '' : ''}>Fertig</button></div>`;
  }
  let entwurf = {};

  function einheitKarte(s, u, t0) {
    const f = (db.fb[s] || {})[u.code];
    const zeigRueck = !['FREI'].includes(u.code);
    let h = `<div class="karte einheit k${u.k}"><h2><span>${esc(u.name)}</span>${marke(u.k)}</h2>
      <p style="margin:0 0 6px">${esc(u.text)}</p>${u.hinweis ? `<div class="hinweis">${esc(u.hinweis)}</div>` : ''}
      <div class="zeile" style="margin-top:8px">${u.min ? `<span class="klein">ca. ${u.min} min</span>` : ''}${u.app ? appLink(u.app) : ''}</div>`;
    if (zeigRueck) {
      const st = f && !f.weg ? f.status : null;
      h += `<div class="rueck"><div class="wahl">${[['ok', '✓ erledigt'], ['kurz', '½ verkürzt'], ['aus', '✗ ausgefallen']].map(([k, n]) => `<button data-a="fb" data-code="${u.code}" data-st="${k}" class="${st === k ? 'on' : ''}">${n}</button>`).join('')}</div>`;
      if (st && st !== 'aus' && u.k > 0) {
        h += `<div class="lab">Wie anstrengend? <span class="klein">(1 = sehr leicht, 10 = maximal)</span></div><div class="wahl rpe">${Array.from({ length: 10 }, (_, i) => `<button data-a="rpe" data-code="${u.code}" data-v="${i + 1}" class="${f.rpe === i + 1 ? 'on' : ''}">${i + 1}</button>`).join('')}</div>
          <div class="zeile"><span class="klein">Minuten</span><input type="number" inputmode="numeric" class="kurz" data-c="min" data-code="${u.code}" value="${f.min || u.min || ''}">${f.src === 'fitlog' ? '<span class="klein">aus FitLog übernommen</span>' : ''}</div>`;
      }
      if (st === 'aus') h += `<p class="klein">Wird nachgeholt, wenn es die Regeln erlauben – schau unter „7 Tage“.</p>`;
      h += '</div>';
    }
    return h + '</div>';
  }

  /* ================= Ansicht: 7 Tage ================= */
  function viewWoche() {
    const p = plan(), s0 = heute();
    let h = `<h1>Die nächsten 7 Tage</h1><div class="unter">Wird jeden Tag neu geplant – nach Regeln, Terminen, Tagesform${wetter ? ' und Wetter' : ''}.</div>`;
    // Vergangene Tage dieser Woche
    const m = D.montag(s0);
    for (let s = m; s < s0; s = D.add(s, 1)) {
      const t = P.istTag(planDaten(), s);
      const namen = t.erledigt.map((c) => (P.E[c] || { name: c }).name);
      const aus = t.aus.map((c) => (P.E[c] || { name: c }).name);
      if (!namen.length && !aus.length) continue;
      h += `<div class="tag vorbei k0"><div class="dat"><span>${D.WTK[D.wd(s)]}</span><b>${+s.slice(8)}.</b></div><div class="inh"><div class="namen">${esc(namen.join(' + ') || '–')}</div>${aus.length ? `<div class="klein status-aus">ausgefallen: ${esc(aus.join(', '))}</div>` : ''}</div></div>`;
    }
    p.tage.forEach((t, i) => {
      const offen = offenTag === t.datum;
      h += `<div class="tag k${t.k} ${i === 0 ? 'heute' : ''}" data-a="tag" data-d="${t.datum}"><div class="dat"><span>${D.WTK[D.wd(t.datum)]}</span><b>${+t.datum.slice(8)}.</b><span>${i === 0 ? 'heute' : D.MON[+t.datum.slice(5, 7) - 1].slice(0, 3)}</span></div>
        <div class="inh"><div class="namen">${esc(t.einheiten.map((u) => u.name).join(' + ') || (t.vorbereitung ? 'Vorbereitung' : 'nur Becken-Routine'))}</div>
        <div class="klein">${marke(t.k)}${t.codes.some((c) => (P.E[c] || {}).wetter) || t.hinweise.some((x) => /Radwetter/.test(x)) ? wetterMarke(t.wetterTag) : ''}</div>
        ${t.hinweise.map((x) => `<div class="hinweis">${esc(x)}</div>`).join('')}
        ${offen ? t.einheiten.map((u) => `<p style="margin:8px 0 0"><b>${esc(u.name)}:</b> ${esc(u.text)}</p>`).join('') : ''}
        ${D.wd(t.datum) === 5 && t.woche >= 1 ? `<label class="check" style="margin-top:6px" onclick="event.stopPropagation()"><input type="checkbox" data-c="salauf" data-d="${t.datum}" ${((db.saLauf[t.datum] || {}).v) ? 'checked' : ''}><span class="klein">7:00 Uhr 6 km locker laufen</span></label>` : ''}
        </div></div>`;
    });
    p.hinweise.forEach((x) => (h += `<div class="hinweis">${esc(x)}</div>`));
    h += `<p class="klein">Tippe auf einen Tag für Details. Farben: <span class="marke hart">hart</span> <span class="marke mittel">mittel</span> <span class="marke locker">locker</span> <span class="marke frei">frei</span></p>`;
    return h;
  }

  /* ================= Ansicht: Termine ================= */
  const ARTEN = { punktspiel: 'Punktspiel', lauf: 'Laufveranstaltung', ganztags: 'Ganztägiger Termin (kein Training)', kein_tt: 'Kein Tischtennis', notiz: 'Notiz' };
  function viewTermine() {
    const s = heute();
    const liste = planDaten().termine.filter((t) => t.datum >= D.add(s, -1)).sort((a, b) => (a.datum < b.datum ? -1 : 1));
    let h = `<h1>Termine</h1><div class="unter">Was hier steht, plant die App fest ein und baut den Rest darum herum.</div>
      <div class="karte"><h2>Neuer Termin</h2>
      <label class="feld"><span>Datum</span><input type="date" id="tmDatum" value="${D.add(s, 1)}"></label>
      <label class="feld"><span>Art</span><select id="tmArt">${Object.entries(ARTEN).map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></label>
      <label class="feld"><span>Text (z. B. „Silvesterlauf 10 km“, „Arzt“)</span><input type="text" id="tmText"></label>
      <button class="btn voll" data-a="termin-neu">Eintragen</button></div>`;
    h += `<div class="karte"><h2>Kommende Termine</h2>${liste.length ? `<ul class="liste">${liste.map((t) => `<li><span><b>${esc(D.WTK[D.wd(t.datum)])} ${+t.datum.slice(8)}.${+t.datum.slice(5, 7)}.</b> ${esc(t.text || ARTEN[t.art])}<br><span class="klein">${esc(ARTEN[t.art])}</span></span><button class="btn grau klein" data-a="termin-weg" data-id="${t.id}">löschen</button></li>`).join('')}</ul>` : '<p class="klein">Keine.</p>'}</div>`;
    const fer = (db.settings.ferien || []).map(([a, b]) => `${fmt(a)} – ${fmt(b)}`).join('<br>');
    h += `<div class="karte"><h2>Schulferien (Hallen zu)</h2><p class="klein">${fer || 'keine eingetragen'}</p><p class="klein">Ändern unter Mehr → Einstellungen.</p></div>`;
    return h;
  }
  const fmt = (s) => `${+s.slice(8)}.${+s.slice(5, 7)}.${s.slice(0, 4)}`;

  /* ================= Ansicht: Mehr ================= */
  const TESTS = [
    ['t1', 'Ruhepuls (Mittel aus 3 Tagen)', 1], ['t2', 'Gewicht kg · Bauch cm', 2], ['t2b', 'Oberarm R / L cm', 2], ['t2c', 'Oberschenkel R / L cm', 2],
    ['t3', '3 Einbeinstand Augen zu L / R (s)', 2], ['t4', '4 Standwaage-Halt L / R (Note 0–3)', 2], ['t5', '5 Standwaage mit Last L / R (kg)', 2],
    ['t6', '6 Step-down Fehler L / R', 2], ['t7', '7 Beckenheben einbeinig L / R', 2], ['t8', '8 Seitstütz L / R (s)', 2], ['t9', '9 5× Aufstehen (s)', 1],
    ['t10', '10 Einbeinig aufstehen L / R', 2], ['t11', '11 Griff-Halten (s)', 1], ['t12', '12 Ellbogen Defizit ° · Schmerz', 2],
    ['t13', '13 Bankstrecke Zeit (min) · Puls', 2], ['t13b', '13 Puls nach 1 min', 1], ['t14', '14 Seitwärts-Test (Anzahl)', 1], ['t15', '15 Schmerz Kreuzbein · Knie', 2], ['t15b', '15 Schmerz Ellbogen', 1]
  ];
  function viewMehr() {
    const st = db.settings, s = heute();
    let h = '<h1>Mehr</h1>';
    // Belastungskonto
    const b = P.belastung(planDaten(), s);
    const fT = { blau: 'unter dem Gewohnten', gruen: 'im grünen Bereich', gelb: 'erhöht – nicht weiter steigern', rot: 'deutlich zu hoch – Woche entlasten' };
    h += `<div class="karte"><h2>Belastungskonto</h2><p>Diese Woche: <b>${Math.round(b.akt)}</b> Punkte${b.quote ? ` · ${b.quote.toFixed(2)} × gewohnt – ${fT[b.farbe]}` : ''}.</p>
      <p class="klein">Punkte = Anstrengung × Minuten aus deinen Rückmeldungen. Der Vergleich mit den letzten 4 Wochen zählt ab Woche 5.</p></div>`;
    // Apps
    h += `<div class="karte"><h2>Apps</h2><div class="apps">${Object.values(APPS).map((a) => `<a href="${a.url}" target="_blank" rel="noopener">${esc(a.name)}</a>`).join('')}</div></div>`;
    // Pulszonen
    h += `<div class="karte"><h2>Pulszonen</h2>${st.ruhepuls ? `<table class="t"><tr><th>Zone</th><th>Rad</th><th>Laufen</th></tr>${P.REGELN.zonen.map((z) => `<tr><td><b>${z.z}</b> ${z.name}</td><td>${P.zone(st, z.z, 'rad')}</td><td>${P.zone(st, z.z, 'lauf')}</td></tr>`).join('')}</table>` : '<p class="klein">Erst Ruhepuls und Maximalpuls eintragen.</p>'}</div>`;
    // Gewicht
    const gw = Object.entries(db.gewicht).filter(([, v]) => v && v.v).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 8);
    h += `<div class="karte"><h2>Gewicht</h2>${gw.length ? `<ul class="liste">${gw.map(([d, v]) => `<li><span>${fmt(d)}</span><b>${v.v} kg</b></li>`).join('')}</ul>` : '<p class="klein">Noch keine Einträge (sonntags unter Heute).</p>'}</div>`;
    // Tests
    const tdat = st.start ? D.montag(st.start) : s;
    const tv = db.tests[tdat] || {};
    h += `<details class="karte"><summary>Eingangstest (Woche 0)</summary><p class="klein">Werte gleich nach dem Test eintippen. Durchführung: Handbuch S. 31.</p>
      <div class="test-zeile klein"><span></span><span>links / Wert</span><span>rechts / 2. Wert</span></div>
      ${TESTS.map(([k, n, z]) => `<div class="test-zeile"><span>${esc(n)}</span><input type="text" inputmode="decimal" data-c="test" data-k="${k}a" value="${esc((tv[k + 'a']) || '')}">${z === 2 ? `<input type="text" inputmode="decimal" data-c="test" data-k="${k}b" value="${esc((tv[k + 'b']) || '')}">` : '<span></span>'}</div>`).join('')}</details>`;
    // Einstellungen
    const ferTxt = (st.ferien || []).map(([a, b2]) => `${fmt(a)}-${fmt(b2)}`).join('\n');
    h += `<details class="karte"><summary>Einstellungen</summary><div style="margin-top:10px">
      <label class="feld"><span>Ruhepuls</span><input type="number" data-c="set" data-k="ruhepuls" value="${st.ruhepuls || ''}"></label>
      <label class="feld"><span>Maximalpuls Rad</span><input type="number" data-c="set" data-k="hfmaxRad" value="${st.hfmaxRad || ''}"></label>
      <label class="feld"><span>Maximalpuls Laufen</span><input type="number" data-c="set" data-k="hfmaxLauf" value="${st.hfmaxLauf || ''}"></label>
      <label class="feld"><span>Beginn der Testwoche (Montag von Woche 0)</span><input type="date" data-c="set" data-k="start" value="${st.start || ''}"></label>
      <label class="feld"><span>Laufstufe</span><select data-c="set" data-k="laufstufe">${['L1', 'L2', 'L3', 'L4', 'L5'].map((x) => `<option ${st.laufstufe === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <label class="feld"><span>Stufe Hallenprogramm (TT-H)</span><select data-c="set" data-k="tthStufe">${[1, 2, 3, 4].map((x) => `<option ${+st.tthStufe === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <label class="feld"><span>Phase</span><select data-c="set" data-k="phase">${[['auto', 'automatisch nach Datum'], ['P', 'Punktspielzeit'], ['U', 'Übergang'], ['R', 'Radsaison']].map(([k, n]) => `<option value="${k}" ${st.phase === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label class="feld"><span>Schulferien (je Zeile: TT.MM.JJJJ-TT.MM.JJJJ)</span><textarea rows="3" data-c="ferien">${esc(ferTxt)}</textarea></label>
      <label class="feld"><span>Ort fürs Wetter (Breite, Länge)</span><input type="text" data-c="ort" value="${st.ort ? `${st.ort.lat}, ${st.ort.lon}` : ''}" placeholder="48.14, 11.58"></label>
      </div></details>`;
    // Abgleich
    const cfg = syncCfg();
    h += `<details class="karte"><summary>Abgleich zwischen Handy und PC</summary><div style="margin-top:10px">
      <p class="klein">${cfg ? `Ablage: <b>${esc(cfg.repo)}</b>, Ordner planer/${cfg.vonFitlog ? ' – Zugang von FitLog übernommen' : ''}. Abgleich läuft automatisch.` : 'Noch kein Abgleich. Ist FitLog in diesem Browser eingerichtet, übernimmt ao Plan dessen Zugang von selbst.'}</p>
      <div class="zeile"><button class="btn" data-a="sync-jetzt">Jetzt abgleichen</button></div>
      ${syncZustand.fehler && syncZustand.fehler !== 'offline' ? `<p class="klein status-aus">${esc(syncZustand.fehler)}</p>` : ''}
      </div></details>`;
    h += `<p class="klein" style="text-align:center">ao Plan ${VERSION} · Regeln aus dem Trainingshandbuch</p>`;
    return h;
  }

  /* ================= Zeichnen ================= */
  function render() {
    const v = { heute: viewHeute, woche: viewWoche, termine: viewTermine, mehr: viewMehr }[tab];
    const offen = [...document.querySelectorAll('details')].map((d) => d.open);
    $('#app').innerHTML = v();
    document.querySelectorAll('details').forEach((d, i) => { if (offen[i]) d.open = true; });
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    zeigeSync();
  }

  /* ================= Aktionen ================= */
  function fbSetzen(code, patch) {
    const s = heute();
    db.fb[s] = db.fb[s] || {};
    const alt = db.fb[s][code] || { min: (P.E[code] || {}).min };
    db.fb[s][code] = Object.assign({}, alt, patch, { t: now() });
    if (db.fb[s][code].src === 'fitlog' && patch.status) delete db.fb[s][code].src;
    speichern(); render();
  }
  const aktionen = {
    'check-wert': (el) => {
      const s = heute(), c = db.checks[s] || {};
      entwurf = Object.assign({}, c, entwurf);
      const v = el.dataset.k === 'schlaf' ? el.dataset.v : +el.dataset.v;
      entwurf[el.dataset.k] = v;
      el.parentNode.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === el));
    },
    'check-fertig': () => {
      const s = heute(), rp = $('#rp') ? +$('#rp').value || null : null;
      const c = Object.assign({}, db.checks[s] || {}, entwurf, { rp, t: now() });
      if (c.isg == null || c.knie == null || c.ell == null) { toast('Bitte bei Kreuzbein, Knie und Ellbogen je eine Zahl antippen.', true); return; }
      db.checks[s] = c; entwurf = {}; checkOffen = false; speichern(); render(); window.scrollTo(0, 0);
    },
    'check-aendern': () => { checkOffen = true; entwurf = Object.assign({}, db.checks[heute()] || {}); render(); },
    fb: (el) => fbSetzen(el.dataset.code, { status: el.dataset.st }),
    rpe: (el) => fbSetzen(el.dataset.code, { rpe: +el.dataset.v }),
    snack: (el) => { const s = heute(); db.snacks[s] = { v: Math.max(0, ((db.snacks[s] || {}).v || 0) + +el.dataset.d), t: now() }; speichern(); render(); },
    gewicht: () => { const v = parseFloat(String($('#gewicht').value).replace(',', '.')); if (!v) return; db.gewicht[heute()] = { v, t: now() }; speichern(); toast('Gewicht gespeichert.'); render(); },
    'termin-neu': () => {
      const datum = $('#tmDatum').value, art = $('#tmArt').value, text = $('#tmText').value.trim();
      if (!datum) { toast('Bitte ein Datum wählen.', true); return; }
      db.termine.push({ id: neueId(), datum, art, text, t: now() }); speichern(); toast('Eingetragen – der Plan ist angepasst.'); render();
    },
    'termin-weg': (el) => { const t = db.termine.find((x) => x.id === el.dataset.id); if (t) { t.weg = true; t.t = now(); speichern(); render(); } },
    'sync-jetzt': () => { if (!syncCfg()) { toast('Kein Abgleich eingerichtet: FitLog in diesem Browser mit Abgleich einrichten.', true); return; } syncJetzt(false); },
    tag: (el) => { offenTag = offenTag === el.dataset.d ? null : el.dataset.d; render(); },
    extra: () => {
      const wahl = prompt('Was hast du zusätzlich gemacht?\n1 Radtour · 2 Spinning · 3 Laufen locker · 4 Yin Yoga · 5 Spaziergang · 6 Kraft A · 7 Kraft B · 8 vitago 1');
      const code = { 1: 'R-G', 2: 'R-S', 3: 'LL', 4: 'Y', 5: 'E', 6: 'K-A', 7: 'K-B', 8: 'V1' }[String(wahl || '').trim()];
      if (!code) return;
      const min = +prompt('Wie viele Minuten?', P.E[code].min) || P.E[code].min;
      const rpe = +prompt('Wie anstrengend (1–10)?', '4') || null;
      fbSetzen(code, { status: 'ok', min, rpe, extra: true });
      toast('Eingetragen.');
    }
  };
  const aenderungen = {
    br: (el) => { db.br[heute()] = { v: el.checked, t: now() }; speichern(); },
    krank: (el) => { entwurf.krank = el.checked; },
    salauf: (el) => { db.saLauf[el.dataset.d] = { v: el.checked, t: now() }; speichern(); render(); },
    aufgabe: (el) => { const a = db.aufgaben.find((x) => x.id === el.dataset.id); if (a) { a.erledigt = el.checked ? heute() : null; a.t = now(); speichern(); } },
    min: (el) => fbSetzen(el.dataset.code, { min: +el.value || null }),
    test: (el) => { const k = db.settings.start ? D.montag(db.settings.start) : heute(); db.tests[k] = Object.assign({}, db.tests[k] || {}, { [el.dataset.k]: el.value, t: now() }); speichern(); },
    set: (el) => { db.settings = Object.assign({}, db.settings, { [el.dataset.k]: el.type === 'number' ? +el.value || null : el.value, t: now() }); speichern(); render(); },
    ferien: (el) => {
      const zeilen = el.value.split(/\n+/).map((z) => z.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})\s*[-–]\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/)).filter(Boolean);
      const iso = (d, m, y) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      db.settings = Object.assign({}, db.settings, { ferien: zeilen.map((m) => [iso(m[1], m[2], m[3]), iso(m[4], m[5], m[6])]), t: now() }); speichern(); render();
    },
    ort: (el) => { const m = el.value.match(/(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)/); db.settings = Object.assign({}, db.settings, { ort: m ? { lat: +m[1], lon: +m[2] } : null, t: now() }); speichern(); wetterHolen(); }
  };
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) { tab = t.dataset.tab; render(); window.scrollTo(0, 0); return; }
    const a = e.target.closest('[data-a]');
    if (a && aktionen[a.dataset.a]) aktionen[a.dataset.a](a, e);
  });
  document.addEventListener('change', (e) => { const el = e.target.closest('[data-c]'); if (el && aenderungen[el.dataset.c]) aenderungen[el.dataset.c](el); });

  /* ================= Start ================= */
  const neuFitlog = fitlogLokal();
  if (neuFitlog) speichern(false);
  render();
  syncJetzt(true);
  wetterHolen();
  window.addEventListener('online', () => { syncJetzt(true); wetterHolen(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (fitlogLokal()) speichern(); render(); syncJetzt(true); } });
  // Um Mitternacht neu zeichnen
  let tagJetzt = heute();
  setInterval(() => { if (heute() !== tagJetzt) { tagJetzt = heute(); render(); } }, 60000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
