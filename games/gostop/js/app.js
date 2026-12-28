/* 레드마 고스톱 · UI 컨트롤러 */
(function () {
  'use strict';
  const D = window.GostopDeck, E = window.GostopEngine, AI = window.GostopAI, Art = window.GostopArt, Snd = window.GostopSound;
  const $ = id => document.getElementById(id);
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const DIFF_BASE = { 초급: 20, 중급: 35, 고급: 50, 프로: 80 };
  const DIFF_DESC = {
    초급: '초급 — 가끔 엉뚱한 패를 냅니다. 승리 +20P',
    중급: '중급 — 무난하게 점수를 챙깁니다. 승리 +35P',
    고급: '고급 — 수읽기와 견제가 들어갑니다. 승리 +50P',
    프로: '프로 — 남은 패를 세고 최선수를 고릅니다. 승리 +80P'
  };
  const DAILY_CAP = 150;
  const PTS_KEY = 'redma_gostop_points_v1';
  const SET_KEY = 'redma_gostop_settings_v1';
  /* 레드겜 허브(iframe) 연결: 테마 동기화(?embed=1&theme=) · ← 레드겜 목록 / 그만하기 복귀 (crossword · ladder · mario 동일 패턴) */
  const IS_EMBED = (function () { try { return window.parent !== window; } catch (e) { return false; } })();
  const URL_THEME = (function () { try { const t = new URLSearchParams(location.search).get('theme'); return (t === 'light' || t === 'dark') ? t : null; } catch (e) { return null; } })();

  let state = null;
  let selCard = null;
  let difficulty = '중급';
  let soundOn = true;
  let theme = (document.body.dataset.theme === 'light') ? 'light' : 'dark';
  let meta = { starter: 'user', round: 0, nagariCarry: false };
  let scoredResult = null;
  let aiLock = false;
  let pendingDiffStart = false;

  // ---------- localStorage ----------
  function todayStr() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function loadPoints() {
    try {
      const o = JSON.parse(localStorage.getItem(PTS_KEY) || 'null');
      if (o && o.date === todayStr()) return o;
    } catch (e) { /* noop */ }
    return { date: todayStr(), earned: 0, streak: 0, games: 0 };
  }
  function savePoints(p) { try { localStorage.setItem(PTS_KEY, JSON.stringify(p)); } catch (e) { /* noop */ } }
  function loadSettings() {
    try {
      const o = JSON.parse(localStorage.getItem(SET_KEY) || 'null');
      if (o) {
        if (o.difficulty && DIFF_BASE[o.difficulty]) difficulty = o.difficulty;
        if (typeof o.soundOn === 'boolean') soundOn = o.soundOn;
        if (o.theme === 'light' || o.theme === 'dark') theme = o.theme;
      }
    } catch (e) { /* noop */ }
    if (URL_THEME) theme = URL_THEME;   /* 허브 테마(?embed=1&theme=)가 저장값보다 우선 */
  }
  function saveSettings() { try { localStorage.setItem(SET_KEY, JSON.stringify({ difficulty, soundOn, theme })); } catch (e) { /* noop */ } }

  // ---------- 카드 캐시 ----------
  const htmlCache = new Map();
  function cardInner(id) {
    if (!htmlCache.has(id)) htmlCache.set(id, Art.cardHTML(D.byId[id]));
    return htmlCache.get(id);
  }
  let backHTML = null;
  function backInner() { if (!backHTML) backHTML = Art.backSVG(); return backHTML; }
  function thumbHTML(id) { return `<div class="thumb" title="${D.byId[id].name}">${cardInner(id)}</div>`; }

  // ---------- 정렬 ----------
  const KIND_ORDER = { gwang: 0, yeolk: 1, tti: 2, pi: 3, dpi: 3 };
  function sortCards(ids) {
    return ids.slice().sort((a, b) => {
      const A = D.byId[a], B = D.byId[b];
      if (A.month !== B.month) return A.month - B.month;
      if (KIND_ORDER[A.kind] !== KIND_ORDER[B.kind]) return KIND_ORDER[A.kind] - KIND_ORDER[B.kind];
      return a.localeCompare(b);
    });
  }

  // ---------- 렌더 ----------
  function chipsHTML(ev) {
    const c = [];
    c.push(`<span class="chip ${ev.gwangCount ? '' : 'dim'}">광 <b>${ev.gwangCount}</b></span>`);
    if (ev.gwangScore > 0) c.push(`<span class="chip done">${ev.gwangLabel} <b>+${ev.gwangScore}</b></span>`);
    c.push(`<span class="chip ${ev.yeolkCount ? '' : 'dim'}">열끗 <b>${ev.yeolkCount}</b></span>`);
    if (ev.godori) c.push(`<span class="chip done">고도리 <b>+5</b></span>`);
    else c.push(`<span class="chip ${ev.godoriMonths.length ? '' : 'dim minor'}">고도리 <b>${ev.godoriMonths.length}/3</b></span>`);
    c.push(`<span class="chip ${ev.ttiCount ? '' : 'dim'}">띠 <b>${ev.ttiCount}</b></span>`);
    const hongHave = ev.ttiCards.filter(id => D.byId[id].sub === 'hong').length;
    const cheongHave = ev.ttiCards.filter(id => D.byId[id].sub === 'cheong').length;
    const choHave = ev.ttiCards.filter(id => D.byId[id].sub === 'cho').length;
    c.push(`<span class="chip ${ev.hongdan ? 'done' : (hongHave ? '' : 'dim minor')}">홍단 <b>${ev.hongdan ? '+3' : hongHave + '/3'}</b></span>`);
    c.push(`<span class="chip ${ev.cheongdan ? 'done' : (cheongHave ? '' : 'dim minor')}">청단 <b>${ev.cheongdan ? '+3' : cheongHave + '/3'}</b></span>`);
    c.push(`<span class="chip ${ev.chodan ? 'done' : (choHave ? '' : 'dim minor')}">초단 <b>${ev.chodan ? '+3' : choHave + '/3'}</b></span>`);
    if (ev.piScore > 0) c.push(`<span class="chip done">피 ${ev.piCount} <b>+${ev.piScore}</b></span>`);
    else c.push(`<span class="chip ${ev.piCount ? '' : 'dim'}">피 <b>${ev.piCount}/10</b></span>`);
    if (ev.hasGukjini) c.push(`<span class="chip">국진 <b>${ev.gukjiniAsPi ? '쌍피 2' : '열끗'}</b></span>`);
    return c.join('');
  }

  function goTagsHTML(who) {
    const t = [];
    const g = state.goCount[who];
    if (g > 0) t.push(`<span class="go-tag">${g}고</span>`);
    const sh = state.shakes[who];
    if (sh > 0) t.push(`<span class="go-tag soft">흔들기 ×${Math.pow(2, sh)}</span>`);
    if (state.bombTurns[who] > 0) t.push(`<span class="go-tag soft">빈 턴 ×${state.bombTurns[who]}</span>`);
    if (state.goCount[who === 'user' ? 'ai' : 'user'] > 0) t.push(`<span class="go-tag soft">상대 고박 주의</span>`);
    return t.join('');
  }

  function renderAI() {
    const ev = E.evaluate(state, 'ai');
    $('aiHand').innerHTML = state.hands.ai.map(() => `<div class="back">${backInner()}</div>`).join('');
    $('aiChips').innerHTML = chipsHTML(ev);
    const strip = $('aiCapStrip');
    strip.innerHTML = state.captured.ai.length ? sortCards(state.captured.ai).map(thumbHTML).join('') : '<span class="cap-empty">획득한 패 없음</span>';
    const g = state.goCount.ai;
    $('aiScoreText').textContent = '기본 ' + ev.basic + '점' + (g ? ' · ' + g + '고' : '') + (state.shakes.ai ? ' · ×' + Math.pow(2, state.shakes.ai) : '');
    $('aiGoTags').innerHTML = goTagsHTML('ai');
    $('aiDiffTag').textContent = state.difficulty;
  }

  function renderMe() {
    const ev = E.evaluate(state, 'user');
    $('myChips').innerHTML = chipsHTML(ev);
    const strip = $('myCapStrip');
    strip.innerHTML = state.captured.user.length ? sortCards(state.captured.user).map(thumbHTML).join('') : '<span class="cap-empty">획득한 패 없음</span>';
    const g = state.goCount.user;
    const bd = ev.breakdown.map(b => `<span class="bd">${b.label} <b>+${b.pts}</b></span>`).join('');
    $('scorePanel').innerHTML =
      `<div class="score-main"><span class="lbl">기본</span><b>${ev.basic}</b><span class="unit">점</span>${g ? `<span class="go-add">${g}고${g === 1 ? ' +1' : g === 2 ? ' +2' : ' +3'}</span>` : ''}${state.shakes.user ? `<span class="go-add">흔들기 ×${Math.pow(2, state.shakes.user)}</span>` : ''}</div>
       <div class="bd-list">${bd || '<span class="bd none">아직 모은 족보 없음</span>'}</div>`;
  }

  function renderFloor() {
    const ids = sortCards(state.floor);
    $('floor').innerHTML = ids.map(id => `<div class="card" data-floor="${id}" aria-label="${D.byId[id].name}">${cardInner(id)}</div>`).join('');
  }

  function renderDeck() {
    $('deckCount').textContent = state.deck.length;
    ['deckBack1', 'deckBack2', 'deckBack3'].forEach((id, i) => {
      $(id).style.opacity = state.deck.length > i ? '1' : '0';
    });
  }

  function renderHand() {
    const locked = state.phase !== 'user-turn';
    const ids = sortCards(state.hands.user);
    if (!ids.length) { $('myHand').innerHTML = '<div class="hand-empty">손에 남은 패가 없습니다</div>'; return; }
    $('myHand').innerHTML = ids.map(id =>
      `<button type="button" class="card ${selCard === id ? 'sel' : ''} ${locked ? 'locked' : ''}" data-card="${id}" aria-label="${D.byId[id].name}" aria-pressed="${selCard === id}">${cardInner(id)}</button>`
    ).join('');
  }

  function renderActionBar() {
    const bar = $('actionBar');
    if (state.phase !== 'user-turn') {
      bar.innerHTML = (state.phase === 'ai-turn' || state.phase === 'ai-select' || state.phase === 'ai-decide')
        ? '<span class="turn-hint ai">레드마 AI 차례입니다…</span>' : '';
      return;
    }
    const info = E.legalInfo(state, 'user');
    const btns = [];
    if (info.handCount > 0) {
      btns.push(`<button type="button" class="act-btn primary" id="actPlay" ${selCard ? '' : 'disabled'}>${selCard ? D.byId[selCard].name + ' 내기' : '낼 패를 고르세요'}</button>`);
    }
    info.canShake.forEach(m => btns.push(`<button type="button" class="act-btn gold" data-shake="${m}">흔들기 · ${m}월 <span class="cnt">×2</span></button>`));
    info.canBomb.forEach(m => btns.push(`<button type="button" class="act-btn warn" data-bomb="${m}">폭탄! · ${m}월 <span class="cnt">×2</span></button>`));
    if (info.canBombTurn) btns.push(`<button type="button" class="act-btn" data-bombturn="1">폭탄 패 (빈 턴) <span class="cnt">×${state.bombTurns.user}</span></button>`);
    if (info.canToggleGukjini) btns.push(`<button type="button" class="act-btn small" data-gukjini="1">9월 국진 → ${info.gukjiniAsPi ? '열끗으로' : '쌍피로'}</button>`);
    bar.innerHTML = btns.join('');
  }

  function renderTurnHint() {
    const el = $('turnHint');
    let text = '', ai = false;
    switch (state.phase) {
      case 'user-turn': text = state.hands.user.length ? '내 차례 — 패를 고르고 [내기]' : '내 차례 — 뒤집기만 진행'; break;
      case 'user-select': text = '가져올 패를 고르세요'; break;
      case 'user-decide': text = '고! 아니면 스톱!'; break;
      case 'ai-turn': text = '레드마 AI가 패를 고르는 중…'; ai = true; break;
      case 'ai-select': text = '레드마 AI가 패를 고르는 중…'; ai = true; break;
      case 'ai-decide': text = '레드마 AI가 고민 중…'; ai = true; break;
      case 'gameover': text = '판 종료'; ai = true; break;
      default: text = '';
    }
    if (state.deck.length === 0 && state.phase !== 'gameover') text += ' · 마지막 패';
    el.textContent = text;
    el.className = 'turn-hint' + (ai ? ' ai' : '');
  }

  function renderStatus() {
    const p = loadPoints();
    $('todayPts').textContent = p.earned + 'P';
    const last = state.log.length ? state.log[state.log.length - 1] : null;
    $('logLine').textContent = last ? last.text : '';
  }

  function renderAll() {
    if (!state) return;
    renderAI(); renderMe(); renderFloor(); renderDeck(); renderHand(); renderActionBar(); renderTurnHint(); renderStatus();
  }

  // ---------- 오버레이 ----------
  function openOverlay(id) { $(id).classList.add('open'); }
  function closeOverlay(id) { $(id).classList.remove('open'); }
  function closeAllOverlays() { ['ovSelect', 'ovDecide', 'ovResult', 'ovRule', 'ovDiff', 'ovQuit', 'ovBye'].forEach(closeOverlay); }

  function toast(msg, ms) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), ms || 1900);
  }

  // ---------- 배너 / 흔들림 ----------
  function bannerHTML(html, ms, cls) {
    return new Promise(res => {
      const el = $('banner');
      el.className = '';
      el.innerHTML = html;
      void el.offsetWidth;
      el.className = ('show ' + (cls || '')).trim();
      setTimeout(() => { el.className = ''; el.innerHTML = ''; res(); }, ms);
    });
  }

  function shakeTable(level) {
    const t = $('table');
    t.classList.remove('shake-1', 'shake-2', 'shake-3');
    void t.offsetWidth;
    const dur = level >= 3 ? 760 : level === 2 ? 620 : 470;
    t.classList.add('shake-' + Math.min(3, level));
    setTimeout(() => t.classList.remove('shake-1', 'shake-2', 'shake-3'), dur);
  }

  function edgeFlash() {
    const e = $('edgeFlash');
    e.classList.remove('on'); void e.offsetWidth; e.classList.add('on');
    setTimeout(() => e.classList.remove('on'), 820);
  }

  // ---------- 고(GO) 연출 ----------
  async function playGoSpectacle(level, actor, opts) {
    opts = opts || {};
    const lv = Math.max(1, Math.min(5, level));
    const bCls = 'go-' + Math.min(4, lv);
    shakeTable(lv >= 3 ? 3 : lv === 2 ? 2 : 1);
    if (lv >= 3) edgeFlash();
    Snd.play('go', lv);
    const small = lv === 1 ? '+1점' : lv === 2 ? '+2점' : '×' + Math.pow(2, lv - 2) + '배';
    const lead = lv === 1 ? '1 GO!' : lv === 2 ? '2 GO!' : lv >= 3 && lv <= 4 ? lv + ' GO' + (lv === 3 ? '!!' : '!!!') : lv + ' GO!!!!';
    const text = `${lead}<small>${small}</small>`;
    const dur = opts.duration || (980 + lv * 55);
    const bannerP = bannerHTML(text, Math.max(900, dur + 140), bCls);
    if (!opts.noGallop) {
      Snd.play('gallop', dur, lv);
      await Promise.all([bannerP, window.GostopGallop.run(lv, { duration: dur, freezeAt: opts.freezeAt })]);
    } else {
      await bannerP;
    }
  }

  // ---------- 이벤트 연출 ----------
  function evalAll() { return { user: E.evaluate(state, 'user'), ai: E.evaluate(state, 'ai') }; }

  async function presentEvents(events) {
    const simple = {
      jjeok: ['쪽!', 'jjeok'], ddadak: ['따닥!', 'ddadak'], ppuk: ['뻑!', 'ppuk'],
      jappuk: ['자뻑!', 'jappuk'], ppeokTake: ['뻑 먹기!', 'ppuk'], sweep: ['싹쓸이!', 'sweep'],
      shake: ['흔들기!', 'shake'], bomb: ['폭탄!', 'bomb'], godori: ['고도리! +5점', 'godori']
    };
    for (const ev of events) {
      if (ev.type === 'go') { await playGoSpectacle(ev.level, ev.actor); continue; }
      const m = simple[ev.type];
      if (!m) continue;
      Snd.play(m[1]);
      if (ev.type === 'bomb') { shakeTable(2); }
      await bannerHTML(m[0], 720, ev.type === 'godori' ? 'small go-2' : 'small');
    }
  }

  async function afterStep(beforeEval) {
    const events = state.lastEvents.slice();
    const after = evalAll();
    ['user', 'ai'].forEach(who => {
      if (after[who].godori && !beforeEval[who].godori) events.push({ type: 'godori', actor: who });
    });
    renderAll();
    await presentEvents(events);
    await drive();
  }

  // ---------- 턴 진행 ----------
  async function drive() {
    if (!state) return;
    renderAll();
    if (state.phase === 'gameover') { await onGameOver(); return; }
    if (aiLock) return;
    if (state.phase === 'ai-turn') { await aiTurn(); return; }
    if (state.phase === 'ai-select') { await aiSelect(); return; }
    if (state.phase === 'ai-decide') { await aiDecide(); return; }
    if (state.phase === 'user-select') { showSelectModal(); return; }
    if (state.phase === 'user-decide') { showDecideModal(); return; }
  }

  async function aiTurn() {
    aiLock = true;
    renderAll();
    await sleep(620);
    if (!state || state.phase !== 'ai-turn') { aiLock = false; return; }
    const mv = AI.chooseMove(state);
    if (!mv) { aiLock = false; return; }
    const before = evalAll();
    try {
      if (mv.type === 'card') E.playCard(state, 'ai', mv.cardId);
      else if (mv.type === 'bomb') E.declareBomb(state, 'ai', mv.month);
      else if (mv.type === 'shake') E.declareShake(state, 'ai', mv.month);
      else if (mv.type === 'bombTurn') E.playBombTurn(state, 'ai');
    } catch (err) { console.error(err); }
    aiLock = false;
    await afterStep(before);
  }

  async function aiSelect() {
    aiLock = true;
    await sleep(420);
    const pick = AI.chooseFloor(state);
    const before = evalAll();
    Snd.play('capture');
    try { E.chooseFloorCard(state, pick); } catch (err) { console.error(err); }
    aiLock = false;
    await afterStep(before);
  }

  async function aiDecide() {
    aiLock = true;
    await sleep(520);
    const choice = AI.chooseGoStop(state);
    const before = evalAll();
    try { E.decideGoStop(state, 'ai', choice); } catch (err) { console.error(err); }
    aiLock = false;
    await afterStep(before);
  }

  // ---------- 사용자 조작 ----------
  function onHandClick(cardId) {
    if (!state || state.phase !== 'user-turn') return;
    if (selCard === cardId) { playSelected(); return; }
    selCard = cardId;
    Snd.play('select');
    renderAll();
  }

  async function playSelected() {
    if (!state || state.phase !== 'user-turn' || !selCard) return;
    const id = selCard; selCard = null;
    const before = evalAll();
    Snd.play('flip');
    try { E.playCard(state, 'user', id); } catch (err) { console.error(err); }
    await afterStep(before);
  }

  async function doShake(month) {
    if (state.phase !== 'user-turn') return;
    selCard = null;
    const before = evalAll();
    try { E.declareShake(state, 'user', month); } catch (err) { console.error(err); }
    await afterStep(before);
  }
  async function doBomb(month) {
    if (state.phase !== 'user-turn') return;
    selCard = null;
    const before = evalAll();
    try { E.declareBomb(state, 'user', month); } catch (err) { console.error(err); }
    await afterStep(before);
  }
  async function doBombTurn() {
    if (state.phase !== 'user-turn') return;
    selCard = null;
    const before = evalAll();
    try { E.playBombTurn(state, 'user'); } catch (err) { console.error(err); }
    await afterStep(before);
  }
  function doToggleGukjini() {
    if (state.phase !== 'user-turn') return;
    try { E.toggleGukjini(state, 'user'); Snd.play('click'); } catch (err) { console.error(err); }
    renderAll();
  }

  // ---------- 바닥 선택 모달 ----------
  function showSelectModal() {
    const p = state.pending; if (!p) return;
    const row = $('selRow');
    const drawn = D.byId[p.drawn];
    row.innerHTML = `<div class="sel-drawn"><div class="card">${cardInner(p.drawn)}</div><div class="sel-label">${drawn.name}</div></div><span class="sel-plus">+</span>` +
      p.options.map(id => `<div class="sel-card" data-opt="${id}" role="button" tabindex="0"><div class="card">${cardInner(id)}</div><div class="sel-label">${D.byId[id].name}</div></div>`).join('');
    row.querySelectorAll('.sel-card').forEach(el => {
      el.addEventListener('click', async () => {
        const id = el.dataset.opt;
        if (state.phase !== 'user-select') return;
        const before = evalAll();
        Snd.play('capture');
        closeOverlay('ovSelect');
        try { E.chooseFloorCard(state, id); } catch (err) { console.error(err); }
        await afterStep(before);
      });
    });
    openOverlay('ovSelect');
  }

  // ---------- 고/스톱 모달 ----------
  function showDecideModal() {
    const ev = E.evaluate(state, 'user');
    const g = state.goCount.user;
    $('decideScore').textContent = ev.basic;
    $('decideBd').innerHTML = ev.breakdown.map(b => `<span class="bd">${b.label} <b>+${b.pts}</b></span>`).join('') || '<span class="bd none">족보 없음</span>';
    $('decideTitle').textContent = g === 0 ? '고! 아니면 스톱!' : g + '고! — 또 갈까요, 이번에 스톱?';
    const nextG = g + 1;
    const nextBonus = Math.min(nextG, 3);
    const nextMult = nextG >= 3 ? ' · ×' + Math.pow(2, nextG - 2) + '배' : '';
    $('btnGo').innerHTML = `고! <small>${nextG}고 · +${nextBonus}점${nextMult}</small>`;
    const stopTotal = (ev.basic + Math.min(g, 3)) * (g >= 3 ? Math.pow(2, g - 2) : 1);
    $('btnStop').innerHTML = `스톱! <small>지금 이기면 ${stopTotal}점${g ? ' (' + g + '고 반영)' : ''}</small>`;
    $('decideNote').textContent = g === 0
      ? '스톱하면 바로 승리합니다. 고를 부르면 배수·가산이 커지지만, 한 번 더 점수를 올려야 다시 고/스톱을 고를 수 있습니다.'
      : '지금 기본점수가 직전 고(' + state.lastGoBase.user + '점)보다 높아야 다시 고/스톱을 고를 수 있습니다. 상대가 먼저 스톱하면 고박 ×2!';
    openOverlay('ovDecide');
  }

  $('btnGo').addEventListener('click', async () => {
    if (!state || state.phase !== 'user-decide') return;
    closeOverlay('ovDecide');
    const before = evalAll();
    try { E.decideGoStop(state, 'user', 'go'); } catch (err) { console.error(err); }
    await afterStep(before);
  });
  $('btnStop').addEventListener('click', async () => {
    if (!state || state.phase !== 'user-decide') return;
    closeOverlay('ovDecide');
    Snd.play('stop');
    const before = evalAll();
    try { E.decideGoStop(state, 'user', 'stop'); } catch (err) { console.error(err); }
    await afterStep(before);
  });

  // ---------- 포인트 정산 ----------
  function awardPoints(result) {
    const p = loadPoints();
    const lines = [];
    let gained = 0;
    if (result.winner === 'user') {
      p.streak += 1; p.games += 1;
      const base = DIFF_BASE[difficulty] || 35;
      lines.push({ label: '기본 승리 (' + difficulty + ')', pts: base });
      gained += base;
      const ew = result.evalWinner;
      if (ew.gwangCount === 5) { lines.push({ label: '명장면 · 5광 승리', pts: 50 }); gained += 50; }
      if (ew.godori) { lines.push({ label: '명장면 · 고도리 승리', pts: 30 }); gained += 30; }
      if (result.goCount >= 3) { lines.push({ label: '명장면 · 3고 이상 승리', pts: 40 }); gained += 40; }
      if (p.streak > 0 && p.streak % 3 === 0) { lines.push({ label: '명장면 · ' + p.streak + '연승 달성', pts: 20 }); gained += 20; }
    } else if (result.winner === 'ai') {
      p.streak = 0; p.games += 1;
    } else {
      p.games += 1;
    }
    const remain = Math.max(0, DAILY_CAP - p.earned);
    const awarded = Math.min(gained, remain);
    p.earned += awarded;
    savePoints(p);
    return { lines, raw: gained, awarded, capped: gained - awarded, earnedToday: p.earned, streak: p.streak, remain: Math.max(0, DAILY_CAP - p.earned) };
  }

  async function onGameOver() {
    renderAll();
    const r = state.result;
    if (!r) return;
    if (meta._scoredFor !== r) {
      meta._scoredFor = r;
      if (r.nagari) { meta.nagariCarry = true; }
      else { meta.starter = r.winner; meta.nagariCarry = false; }
      meta._pts = awardPoints(r);
      if (!r.nagari) {
        if (r.winner === 'user') Snd.play('win'); else Snd.play('lose');
      } else Snd.play('nagari');
      if (meta._pts.awarded > 0) setTimeout(() => Snd.play('coin'), 650);
    }
    renderStatus();
    await sleep(480);
    showResultModal(r, meta._pts);
  }

  function resLine(label, pts) { return `<div class="res-line"><span>${label}</span><b>+${pts}</b></div>`; }

  function showResultModal(r, pts) {
    const meWin = r.winner === 'user';
    const titleCls = r.nagari ? 'draw' : meWin ? 'win' : 'lose';
    const title = r.nagari ? '나가리' : meWin ? '승리!' : '패배';
    const evW = r.evalWinner, evL = r.evalLoser;
    let head = `<div class="res-title ${titleCls}">${title}</div>`;
    if (!r.nagari) {
      const who = meWin ? '나' : '레드마 AI';
      const multText = r.mults.length ? ' · ' + r.mults.map(m => m.name + ' ×' + m.mult).join(' · ') : '';
      const goText = r.goCount ? ` + ${r.goBonus} (${r.goCount}고)` : '';
      const goMult = r.goMult > 1 ? ' · 고 배수 ×' + r.goMult : '';
      const reason = r.reason === 'threeppeok' ? '3뻑 승리' : (r.goCount ? r.goCount + '고 후 스톱' : '스톱');
      head += `<div class="res-score">${who} <b>${r.total}</b>점</div>
        <div class="res-formula">${reason} · 기본 ${r.base}${goText}${goMult}${multText}</div>`;
    } else {
      head += `<div class="res-formula">아무도 스톱하지 못했습니다. 다음 판은 판돈 ×2가 적용됩니다.</div>`;
    }

    let scoreBox, oppBox;
    if (!r.nagari) {
      const rows = r.breakdown.map(b => resLine(b.label, b.pts)).join('') || '<div class="res-line"><span>족보 없음</span><b>0</b></div>';
      const mults = r.mults.map(m => `<span class="mult">${m.name} ×${m.mult}<small> ${m.note}</small></span>`).join('');
      scoreBox = `<div class="res-box"><h4>${meWin ? '내' : '레드마 AI'} 점수 내역</h4>
        ${rows}
        <div class="res-line total"><span>기본 점수</span><b>${r.base}</b></div>
        ${r.goCount ? resLine(r.goCount + '고 가산', r.goBonus) : ''}
        ${r.goMult > 1 ? `<div class="res-line"><span>고 배수</span><b>×${r.goMult}</b></div>` : ''}
        ${mults ? `<div class="res-mults">${mults}</div>` : ''}
        <div class="res-line total"><span>최종</span><b>${r.total}점</b></div></div>`;
      oppBox = `<div class="res-box"><h4>상대 기록</h4>
        <div class="res-line"><span>광</span><b>${evL.gwangCount}장</b></div>
        <div class="res-line"><span>열끗</span><b>${evL.yeolkCount}장${evL.godori ? ' · 고도리' : ''}</b></div>
        <div class="res-line"><span>띠</span><b>${evL.ttiCount}장</b></div>
        <div class="res-line"><span>피</span><b>${evL.piCount}장</b></div>
        <div class="res-line"><span>기본 점수</span><b>${evL.basic}점</b></div>
        <div class="res-line"><span>고</span><b>${r.loser === 'user' ? state.goCount.user : state.goCount.ai}회</b></div>
      </div>`;
    } else {
      scoreBox = `<div class="res-box"><h4>내 기록</h4>
        <div class="res-line"><span>기본 점수</span><b>${E.evaluate(state, 'user').basic}점</b></div>
        <div class="res-line"><span>고</span><b>${state.goCount.user}회</b></div></div>`;
      oppBox = `<div class="res-box"><h4>레드마 AI 기록</h4>
        <div class="res-line"><span>기본 점수</span><b>${E.evaluate(state, 'ai').basic}점</b></div>
        <div class="res-line"><span>고</span><b>${state.goCount.ai}회</b></div></div>`;
    }

    // 포인트 box
    let ptsBox = '';
    if (pts) {
      const pLines = pts.lines.length ? pts.lines.map(l => `<div class="pts-line"><span>${l.label}</span><b>+${l.pts}P</b></div>`).join('') : '<div class="pts-line"><span>이번 판 승리 포인트 없음</span><b>0P</b></div>';
      ptsBox = `<div class="res-box"><h4>포인트 정산</h4>
        ${pLines}
        ${pts.capped > 0 ? `<div class="pts-line cap"><span>일일 상한(150P) 초과</span><b>-${pts.capped}P</b></div>` : ''}
        <div class="pts-awarded"><span>이번 판 적립</span><b>+${pts.awarded}P</b></div>
        <div class="pts-bar"><i style="width:${Math.min(100, pts.earnedToday / DAILY_CAP * 100).toFixed(1)}%"></i></div>
        <div class="pts-note">오늘 적립 ${pts.earnedToday}P / 150P · 연속 승리 ${pts.streak}판<br>1P = 1원 가치 · 현금 환전 불가 · 구독 전용</div>
      </div>`;
    }

    const m = $('resultModal');
    m.innerHTML = `<div class="res-head">${head}</div>
      <div class="res-cols">${scoreBox}${ptsBox}</div>
      <div class="res-cols" style="margin-top:8px">${oppBox}<div class="res-box"><h4>다음 판</h4>
        <div class="res-line"><span>선 (먼저 패 내기)</span><b>${meta.starter === 'user' ? '나' : '레드마 AI'}</b></div>
        <div class="res-line"><span>난이도</span><b>${difficulty} (승리 +${DIFF_BASE[difficulty]}P)</b></div>
        <div class="res-line"><span>오늘 남은 한도</span><b>${Math.max(0, DAILY_CAP - loadPoints().earned)}P</b></div>
      </div></div>
      <div class="res-actions">
        <button type="button" class="act-btn primary" id="btnAgain">다시 한 판</button>
        <button type="button" class="act-btn" id="btnChangeDiff">난이도 바꾸기</button>
        <button type="button" class="act-btn warn" id="btnResultQuit">그만하기</button>
      </div>`;
    $('btnAgain').addEventListener('click', () => { closeOverlay('ovResult'); startRound(); });
    $('btnChangeDiff').addEventListener('click', () => { openDiff(true); });
    $('btnResultQuit').addEventListener('click', () => { closeOverlay('ovResult'); openQuit(); });
    openOverlay('ovResult');
  }

  // ---------- 난이도 ----------
  function updateDiffUI() {
    document.querySelectorAll('#diffSeg button').forEach(b => b.classList.toggle('on', b.dataset.diff === difficulty));
    $('aiDiffTag').textContent = difficulty;
  }
  function setDifficulty(d) {
    if (!DIFF_BASE[d]) return;
    difficulty = d;
    if (state && state.phase !== 'gameover') state.difficulty = d;
    updateDiffUI(); saveSettings();
  }
  function openDiff(startAfter) {
    pendingDiffStart = !!startAfter;
    $('diffPick').innerHTML = ['초급', '중급', '고급', '프로'].map(d =>
      `<button type="button" class="diff-card ${d === difficulty ? 'on' : ''}" data-d="${d}"><b>${d}</b><span>승리 +${DIFF_BASE[d]}P</span></button>`).join('');
    $('diffDesc').textContent = DIFF_DESC[difficulty];
    $('diffPick').querySelectorAll('.diff-card').forEach(b => {
      b.addEventListener('click', () => {
        setDifficulty(b.dataset.d);
        $('diffPick').querySelectorAll('.diff-card').forEach(x => x.classList.toggle('on', x.dataset.d === difficulty));
        $('diffDesc').textContent = DIFF_DESC[difficulty];
        Snd.play('click');
      });
    });
    openOverlay('ovDiff');
  }
  $('btnDiffCancel').addEventListener('click', () => {
    closeOverlay('ovDiff');
    if (pendingDiffStart && state) { openOverlay('ovResult'); }
    pendingDiffStart = false;
  });
  // 난이도 카드 더블클릭/확정: 카드 클릭은 선택, 아래 확인 버튼 역할을 위해 diff 카드 재클릭 시 시작
  $('diffPick').addEventListener('dblclick', e => {
    const b = e.target.closest('.diff-card'); if (!b) return;
    closeOverlay('ovDiff');
    if (pendingDiffStart) { closeOverlay('ovResult'); startRound(); }
    pendingDiffStart = false;
  });

  // ---------- 규칙 모달 ----------
  function buildRules() {
    $('ruleModal').innerHTML = `
      <h2>레드마 고스톱 규칙</h2>
      <div class="rules-grid">
        <section>
          <h3>한 판의 흐름</h3>
          <ul>
            <li>정통 2인 맞고 · 화투 48장(광 5 · 열끗 9 · 띠 10 · 피 24). 피 24장에는 11월 쌍피 2장·12월 쌍피 1장이 들어 있고, 쌍피는 피 2장으로 셉니다.</li>
            <li>나 10장 · 레드마 AI 10장 · 바닥 8장 · 더미 20장으로 시작합니다. 내 턴에 손패 1장을 내고(바닥 같은 월이 2장이면 가져올 1장을 고릅니다) 더미 1장을 뒤집습니다.</li>
            <li>바닥 같은 월 3장이 한꺼번에 모이면 뻑으로 남고, 남은 4번째 패를 가져가는 사람이 4장을 모두 획득합니다.</li>
            <li>기본 점수 <b>7점 이상</b>이면 턴이 끝날 때마다 <b>고</b>(계속) 또는 <b>스톱</b>(승리)을 고릅니다. 더미와 손패가 모두 떨어지면 마지막 행동자의 점수가 7점 이상일 때만 승리, 아니면 나가리(다음 판 ×2)입니다.</li>
          </ul>
        </section>
        <section>
          <h3>점수표</h3>
          <table class="rule-table">
            <tr><td>광 5장</td><td>15점</td></tr>
            <tr><td>광 4장</td><td>4점</td></tr>
            <tr><td>광 3장 (비광 없음)</td><td>3점</td></tr>
            <tr><td>비 3광 (12월 비광 포함)</td><td>2점</td></tr>
            <tr><td>고도리 (2월 꾀꼬리 · 4월 두견새 · 8월 기러기)</td><td>+5점</td></tr>
            <tr><td>열끗 5장부터</td><td>장수 − 4점</td></tr>
            <tr><td>띠 5장부터</td><td>장수 − 4점</td></tr>
            <tr><td>홍단(1·2·3) · 청단(6·9·10) · 초단(4·5·7)</td><td>각 +3점</td></tr>
            <tr><td>피 10장부터 (쌍피 = 2장)</td><td>피 수 − 9점</td></tr>
            <tr><td>9월 국진</td><td>열끗 ↔ 쌍피(2장) 전환</td></tr>
          </table>
        </section>
        <section>
          <h3>특수 규칙</h3>
          <ul>
            <li><span class="kbd">쪽</span> 바닥 같은 월 2장에 손패 1장을 붙여 3장을 한꺼번에 먹거나, 바닥에 그 월이 없는데 낸 패와 뒤집은 패가 같은 월이 되면 <b>상대 피 1장을 뺏습니다.</b></li>
            <li><span class="kbd">뻑</span> 바닥 1장 + 손패 1장으로 먹은 뒤 뒤집은 패가 같은 월이면 3장을 바닥에 남깁니다. <span class="kbd">자뻑</span>은 뻑을 낸 사람이 그 4번째 패를 가져가 <b>피 2장</b>, 남이 가져가면(<span class="kbd">뻑 먹기</span>) <b>피 1장</b>을 뺏습니다. 뻑을 3번 내면 <b>3뻑 승리</b>(7점 기준)입니다.</li>
            <li><span class="kbd">따닥</span> 바닥 2장 + 손패 1장(쪽)에 이어 뒤집은 패까지 같은 월이면 4장 모두 가져오고 <b>피 1장을 더 뺏습니다.</b></li>
            <li><span class="kbd">싹쓸이</span> 내 차례에 바닥을 모두 비우면 <b>상대 피 1장</b>을 더 뺏습니다.</li>
            <li><span class="kbd">흔들기</span> 손에 같은 월 3장이 있고 바닥에 그 월이 없을 때 선언 → 3장을 모두 내 획득 패로 가져오고(뒤집기 없이 턴 종료) 승리 시 <b>×2</b>.</li>
            <li><span class="kbd">폭탄</span> 손에 같은 월 3장 + 바닥에 그 월 1장 → 4장을 한꺼번에 가져오고 <b>×2</b>, 빈 턴 카드 <b>2장</b>을 받습니다. 빈 턴 카드는 뒤집기만 하는 턴입니다.</li>
            <li><span class="kbd">국진</span> 9월 열끗을 가진 사람은 자기 차례에 열끗 ↔ 쌍피(피 2장)로 바꿀 수 있습니다.</li>
          </ul>
        </section>
        <section>
          <h3>고 · 스톱과 박</h3>
          <ul>
            <li>1고 <b>+1점</b> · 2고 <b>+2점</b> · 3고 이상 <b>+3점</b>에 <b>×2^(고−2)</b> (3고 ×2 · 4고 ×4 · 5고 ×8).</li>
            <li>고를 부른 뒤에는 직전 고 때보다 기본 점수가 <b>더 높아야</b> 다시 고/스톱을 고를 수 있고, 상대가 먼저 스톱하면 <b>고박 ×2</b>.</li>
            <li><b>피박 ×2</b> 피로 점수를 냈고 상대 피가 1~7장 · <b>광박 ×2</b> 광 점수가 있고 상대 광이 0장 · <b>멍박 ×2</b> 열끗 7장 이상.</li>
            <li><b>흔들기/폭탄 ×2</b>(횟수만큼) · <b>고박 ×2</b> · <b>나가리 이월 ×2</b>. 모든 배수는 곱합니다.</li>
          </ul>
        </section>
        <section style="grid-column:1/-1">
          <h3>포인트 안내</h3>
          <ul>
            <li><b>기본 승리 포인트</b> — 초급 +20P · 중급 +35P · 고급 +50P · 프로 +80P</li>
            <li><b>명장면 보너스</b> — 5광 달성 승리 +50P · 고도리 달성 승리 +30P · 3고 이상 달성 승리 +40P · 3연승 달성 +20P</li>
            <li><b>일일 상한 150P</b> — 하루 합계 150P까지 적립되며, 초과분은 이월되지 않습니다. 1P = 1원 가치 · 현금 환전 불가 · 구독 전용입니다. 포인트는 현금 베팅에 쓰지 않습니다.</li>
          </ul>
        </section>
      </div>
      <p class="rule-credit">화투 패 일러스트: Louie Mantia, Jr. · Marcus Richert · Spenĉjo — Wikimedia Commons Category:SVG Hwatu (CC BY-SA 4.0)</p>
      <div class="actions"><button type="button" class="act-btn primary" id="btnRuleClose">확인</button></div>`;
    $('btnRuleClose').addEventListener('click', () => { closeOverlay('ovRule'); Snd.play('click'); });
  }

  // ---------- 그만하기 / 작별 ----------
  function leaveToHub() {
    try { window.GostopGallop.stop(); } catch (e) {}
    try { window.parent.postMessage({ source: 'redgame-gostop', type: 'rg-back' }, '*'); } catch (e) {}
    /* 허브로 복귀 + 다음 입장 때 새 판이 준비되도록 게임 화면 초기화 */
    setTimeout(() => { try { location.replace(location.pathname + location.search); } catch (e) { try { location.reload(); } catch (e2) {} } }, 60);
  }
  function openQuit() {
    const p = loadPoints();
    $('quitMsg').textContent = state && state.phase !== 'gameover'
      ? '진행 중인 판은 저장되지 않습니다. 오늘 적립 ' + p.earned + 'P는 그대로 남아 있습니다.'
      : '오늘 적립 ' + p.earned + 'P는 그대로 남아 있습니다.';
    openOverlay('ovQuit');
  }
  $('btnQuitCancel').addEventListener('click', () => { closeOverlay('ovQuit'); Snd.play('click'); });
  $('btnQuitConfirm').addEventListener('click', () => {
    closeAllOverlays();
    window.GostopGallop.stop();
    if (IS_EMBED) { leaveToHub(); return; }   /* 허브 안에서는 그만하기 → 레드겜 목록 복귀 */
    const p = loadPoints();
    $('byeMsg').textContent = '오늘 적립 ' + p.earned + 'P';
    $('byeSub').textContent = '1P = 1원 가치 · 현금 환전 불가 · 구독 전용 · 내일 다시 도전하세요!';
    openOverlay('ovBye');
  });
  $('btnRestart').addEventListener('click', () => {
    closeOverlay('ovBye');
    meta = { starter: 'user', round: 0, nagariCarry: false };
    startRound();
  });

  // ---------- 버튼 바인딩 ----------
  $('myHand').addEventListener('click', e => {
    const el = e.target.closest('.card[data-card]');
    if (el) onHandClick(el.dataset.card);
  });
  $('actionBar').addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.id === 'actPlay') { playSelected(); return; }
    if (t.dataset.shake) { doShake(Number(t.dataset.shake)); return; }
    if (t.dataset.bomb) { doBomb(Number(t.dataset.bomb)); return; }
    if (t.dataset.bombturn) { doBombTurn(); return; }
    if (t.dataset.gukjini) { doToggleGukjini(); return; }
  });
  $('floor').addEventListener('click', e => {
    const el = e.target.closest('.card[data-floor]');
    if (el) {
      const c = D.byId[el.dataset.floor];
      toast(c.name + ' · ' + (c.kind === 'gwang' ? '광' : c.kind === 'yeolk' ? (c.bird ? '고도리(열끗)' : '열끗') : c.kind === 'tti' ? c.short : c.kind === 'dpi' ? '쌍피' : '피'));
    }
  });
  $('diffSeg').addEventListener('click', e => {
    const b = e.target.closest('button[data-diff]'); if (!b) return;
    setDifficulty(b.dataset.diff);
    Snd.play('click');
    toast('난이도 ' + difficulty + ' · 승리 +' + DIFF_BASE[difficulty] + 'P');
    if (state && state.phase !== 'gameover') { renderAI(); renderTurnHint(); }
  });
  $('btnRule').addEventListener('click', () => { buildRules(); openOverlay('ovRule'); Snd.play('click'); });
  $('btnTheme').addEventListener('click', () => {
    Snd.play('click');
    if (IS_EMBED) { try { window.parent.postMessage({ source: 'redgame-gostop', type: 'rg-toggle-theme' }, '*'); } catch (e) {} return; }
    theme = theme === 'dark' ? 'light' : 'dark';
    applyTheme(); saveSettings();
  });
  const backHub = $('btnBackHub');
  if (backHub) backHub.addEventListener('click', (ev) => {
    if (!IS_EMBED) return;                      /* 단독 페이지: ../../index.html#redgame 로 바로 이동 */
    ev.preventDefault();
    leaveToHub();
  });
  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'rg-theme' && (d.theme === 'dark' || d.theme === 'light')) {
      theme = d.theme;
      applyTheme();
    }
  });
  $('btnSound').addEventListener('click', () => {
    soundOn = !soundOn;
    Snd.setEnabled(soundOn);
    applySoundUI(); saveSettings();
    if (soundOn) Snd.play('click');
  });
  $('btnQuit').addEventListener('click', () => { openQuit(); Snd.play('click'); });

  function applyTheme() {
    document.body.dataset.theme = theme;
    const b = $('btnTheme');
    b.querySelector('.ic').textContent = theme === 'dark' ? '🌙' : '☀️';
    b.querySelector('.lbl').textContent = theme === 'dark' ? '다크' : '라이트';
    document.querySelector('meta[name="theme-color"]').setAttribute('content', theme === 'dark' ? '#04100b' : '#ecdfc6');
  }
  function applySoundUI() {
    const b = $('btnSound');
    b.querySelector('.ic').textContent = soundOn ? '🔊' : '🔇';
    b.querySelector('.lbl').textContent = soundOn ? '소리' : '꺼짐';
    b.classList.toggle('off', !soundOn);
  }

  // ---------- 라운드 시작 ----------
  function startRound() {
    closeAllOverlays();
    window.GostopGallop.stop();
    const el = $('banner'); el.className = ''; el.innerHTML = '';
    meta.round++;
    selCard = null;
    scoredResult = null;
    meta._scoredFor = null; meta._pts = null;
    const seed = (Date.now() ^ (meta.round * 7919) ^ Math.floor(Math.random() * 1e9)) & 0x7fffffff;
    state = E.newGame({ starter: meta.starter, difficulty, seed, nagariCarry: meta.nagariCarry });
    renderAll();
    Snd.play('flip');
    drive();
  }

  // ---------- 내부 검증/연출 트리거 ----------
  window.__triggerGoDemo = function (level, opts) { return playGoSpectacle(level || 1, 'user', opts || {}); };
  window.__game = {
    get state() { return state; },
    startRound, setDifficulty, playGoSpectacle,
    get meta() { return meta; },
    get points() { return loadPoints(); },
    awardPoints,
    resetDemo() { window.GostopGallop.stop(); const el = $('banner'); el.className = ''; el.innerHTML = ''; }
  };

  // ---------- 부팅 ----------
  loadSettings();
  Snd.setEnabled(soundOn);
  applyTheme(); applySoundUI(); updateDiffUI();
  document.addEventListener('pointerdown', () => Snd.unlock(), { once: true });
  window.addEventListener('resize', () => { if (window.GostopGallop) window.GostopGallop.resize(); });
  startRound();
})();
