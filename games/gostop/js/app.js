/* 레드마 고스톱 · UI 컨트롤러 */
(function () {
  'use strict';
  const D = window.GostopDeck, E = window.GostopEngine, AI = window.GostopAI, Art = window.GostopArt, Snd = window.GostopSound;
  const $ = id => document.getElementById(id);
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* 전체 템포 — 한 곳에서 관리 */
  const TIMING = {
    aiThink: 780,      /* 내 턴 종료 → AI 낼 패 결정 */
    aiSelect: 620,     /* AI 바닥 2장 중 선택 */
    aiDecide: 650,     /* AI 고/스톱 고민 */
    playFly: 390,      /* 손패(또는 AI 손패) → 바닥 */
    pinchIn: 95,       /* 내 패 클릭 → 엄지·검지 손끝이 휙 날아와 집기 */
    pinchFly: 235,     /* 집은 채 카드와 함께 바닥으로 */
    handExit: 135,     /* 도착 후 손끝이 튕겨 퇴장 */
    flip: 340,         /* 중앙 더미 3D 뒤집기 */
    flipHold: 400,     /* 앞면 확인 정지 */
    drawnFly: 300,     /* 뒤집은 패 → 바닥 짝 */
    matchHold: 560,    /* 짝 금본 하이라이트 정지 */
    captureFly: 860,   /* 먹은 패 곡선 비행 */
    stripPulse: 560,   /* 먹은 패 구역 도착 펄스 */
    banner: 720        /* 이벤트 배너 */
  };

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
  let difficulty = '중급';
  let soundOn = true;
  let theme = (document.body.dataset.theme === 'light') ? 'light' : 'dark';
  let meta = { starter: 'user', round: 0, nagariCarry: false };
  let scoredResult = null;
  let aiLock = false;
  let pendingDiffStart = false;
  /* 입장 나팔(경마장 Call to the Post) — 입장 · 새 판 시작 때 1회.
     브라우저 자동재생 제한으로 아직 AudioContext가 잠겨 있으면 entryBuglePending에 걸어 두고
     첫 클릭/터치(unlock) 순간 버퍼 로딩을 기다렸다가 딱 1회 재생한다. */
  let entryBuglePending = false;
  let entryBugleWaiting = false;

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
  /* 먹은 패 족보별 고정 칸 (나 · 레드마 AI 공통) — 빈 칸도 자리를 잡아 두어 어디로 들어오는지 바로 보인다 */
  const CAP_SLOTS = [
    { key: 'gwang', label: '광' },
    { key: 'godori', label: '고도리' },
    { key: 'yeolk', label: '열끗' },
    { key: 'hong', label: '홍단' },
    { key: 'cheong', label: '청단' },
    { key: 'cho', label: '초단' },
    { key: 'bi', label: '기타띠' },
    { key: 'pi', label: '피' }
  ];
  function capGroupOf(id, who) {
    const c = D.byId[id];
    if (c.kind === 'gwang') return 'gwang';
    if (c.kind === 'yeolk') {
      if (id === 'm09-yeolk' && state.gukjiniAsPi[who]) return 'pi';
      return c.godori ? 'godori' : 'yeolk';
    }
    if (c.kind === 'tti') return c.sub === 'hong' ? 'hong' : c.sub === 'cheong' ? 'cheong' : c.sub === 'cho' ? 'cho' : 'bi';
    return 'pi';   /* 피 · 쌍피 */
  }
  let slotPulseUntil = { user: {}, ai: {} };
  let justInUntil = {};   /* 방금 합류한 먹은 패 → renderAll 뒤에도 강조 스케일 유지 */
  function pulseSlot(who, key) {
    slotPulseUntil[who][key] = Date.now() + TIMING.stripPulse + 120;
    const slotsEl = who === 'user' ? $('myCapSlots') : $('aiCapSlots');
    const el = slotsEl && slotsEl.querySelector(`.cap-slot[data-slot="${key}"]`);
    if (el) el.classList.add('slot-pulse');
    const until = slotPulseUntil[who][key];
    setTimeout(() => {
      if (slotPulseUntil[who][key] === until) delete slotPulseUntil[who][key];
      document.querySelectorAll(`.cap-slot[data-slot="${key}"].slot-pulse`).forEach(e => { if (Date.now() >= until) e.classList.remove('slot-pulse'); });
    }, TIMING.stripPulse + 150);
  }
  function capSlotsHTML(who) {
    const ev = E.evaluate(state, who);
    const groups = {};
    CAP_SLOTS.forEach(s => { groups[s.key] = []; });
    state.captured[who].forEach(id => { const g = capGroupOf(id, who); if (groups[g]) groups[g].push(id); });
    const doneMap = { gwang: ev.gwangScore > 0, godori: ev.godori, hong: ev.hongdan, cheong: ev.cheongdan, cho: ev.chodan, pi: ev.piScore > 0 };
    return CAP_SLOTS.map(s => {
      const ids = sortCards(groups[s.key]);
      const done = !!doneMap[s.key] && ids.length > 0;
      let cnt;
      if (s.key === 'pi') cnt = ev.piCount + '장';
      else if (s.key === 'godori' || s.key === 'hong' || s.key === 'cheong' || s.key === 'cho') cnt = Math.min(ids.length, 3) + '/3';
      else cnt = String(ids.length);
      const pulsing = !!(slotPulseUntil[who][s.key] && Date.now() < slotPulseUntil[who][s.key]);
      const cls = 'cap-slot ' + s.key + (done ? ' done' : '') + (ids.length ? '' : ' empty') + (pulsing ? ' slot-pulse' : '');
      const tnow = Date.now();
      const thumbs = ids.map(id => `<div class="thumb${(justInUntil[id] && justInUntil[id] > tnow) ? ' just-in' : ''}" data-id="${id}" title="${D.byId[id].name}">${cardInner(id)}</div>`).join('');
      return `<div class="${cls}" data-slot="${s.key}">` +
        `<div class="slot-head"><span class="slot-lbl">${s.label}</span></div>` +
        `<b class="slot-cnt"${ids.length ? '' : ' hidden'}>${cnt}</b>` +
        `<div class="slot-strip" data-slot-strip="${s.key}">${ids.length ? thumbs : '<span class="slot-ph"></span>'}</div>` +
        `</div>`;
    }).join('');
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
    $('aiCapSlots').innerHTML = capSlotsHTML('ai');
    const g = state.goCount.ai;
    $('aiScoreText').innerHTML = '기본 <b>' + ev.basic + '</b>점' + (g ? ' · ' + g + '고' : '') + (state.shakes.ai ? ' · ×' + Math.pow(2, state.shakes.ai) : '');
    $('aiGoTags').innerHTML = goTagsHTML('ai');
    $('aiDiffTag').textContent = state.difficulty;
  }

  function renderMe() {
    const ev = E.evaluate(state, 'user');
    $('myCapSlots').innerHTML = capSlotsHTML('user');
    const g = state.goCount.user;
    const bd = ev.breakdown.map(b => `<span class="bd">${b.label} <b>+${b.pts}</b></span>`).join('');
    const myTurn = state.phase === 'user-turn' || state.phase === 'user-select' || state.phase === 'user-decide';
    $('scorePanel').innerHTML =
      `${myTurn ? '<span class="turn-badge me on">내 차례</span>' : ''}<div class="score-main"><span class="lbl">기본</span><b>${ev.basic}</b><span class="unit">점</span>${g ? `<span class="go-add">${g}고${g === 1 ? ' +1' : g === 2 ? ' +2' : ' +3'}</span>` : ''}${state.shakes.user ? `<span class="go-add">흔들기 ×${Math.pow(2, state.shakes.user)}</span>` : ''}</div>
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
      `<button type="button" class="card ${locked ? 'locked' : ''}" data-card="${id}" aria-label="${D.byId[id].name} — 눌러서 내기"${locked ? ' disabled' : ''}>${cardInner(id)}</button>`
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
      case 'user-turn': text = state.hands.user.length ? '내 차례 — 낼 패를 누르세요' : '내 차례 — 뒤집기만 진행'; break;
      case 'user-select': text = '가져올 패를 고르세요'; break;
      case 'user-decide': text = '고! 아니면 스톱!'; break;
      case 'ai-turn': text = '레드마 AI가 패를 고르는 중…'; ai = true; break;
      case 'ai-select': text = '레드마 AI가 패를 고르는 중…'; ai = true; break;
      case 'ai-decide': text = '🤔 레드마 AI가 고/스톱 고민 중…'; ai = true; break;
      case 'gameover': text = '판 종료'; ai = true; break;
      default: text = '';
    }
    if (state.deck.length === 0 && state.phase !== 'gameover') text += ' · 마지막 패';
    el.textContent = text;
    el.className = 'turn-hint' + (ai ? ' ai' : '') + (state.phase === 'ai-decide' ? ' thinking' : '');
    const ab = $('aiTurnBadge');
    if (ab) ab.classList.toggle('on', ai && state.phase !== 'gameover');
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

  // ---------- 먹은 패 수집 애니메이션 (원본 화투 앞면 그대로 · 곡선 비행) ----------
  const REDUCED_MOTION = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  let animBusy = false;
  let stagedDrawn = null;   // 바닥 2장 중 선택 대기 중인 뒤집은 패 (플로팅)

  function visSnapshot() {
    return {
      hands: { user: state.hands.user.slice(), ai: state.hands.ai.slice() },
      floor: state.floor.slice(),
      captured: { user: state.captured.user.slice(), ai: state.captured.ai.slice() },
      deckLen: state.deck.length,
      deckTop: state.deck[0] || null
    };
  }
  function r2(r) { return { left: r.left, top: r.top, width: r.width, height: r.height }; }
  function animLayerEl() { return $('animLayer'); }
  function clearAnimLayer() { const l = animLayerEl(); if (l) l.innerHTML = ''; stagedDrawn = null; }

  function makeFloatCard(id, rect, back) {
    const el = document.createElement('div');
    el.className = 'float-card';
    el.dataset.card = id;
    el.style.left = rect.left + 'px';
    el.style.top = rect.top + 'px';
    el.style.width = rect.width + 'px';
    el.style.height = rect.height + 'px';
    el.innerHTML = back
      ? `<div class="flip3d"><div class="face back"><div class="card">${backInner()}</div></div><div class="face front"><div class="card">${cardInner(id)}</div></div></div>`
      : `<div class="card">${cardInner(id)}</div>`;
    animLayerEl().appendChild(el);
    return el;
  }

  function reanchor(el) {
    const r = el.getBoundingClientRect();
    el.getAnimations().forEach(a => { try { a.cancel(); } catch (e) {} });
    el.querySelectorAll('.flip3d').forEach(c => c.getAnimations().forEach(a => { try { a.cancel(); } catch (e) {} }));
    el.style.left = r.left + 'px'; el.style.top = r.top + 'px';
    el.style.width = r.width + 'px'; el.style.height = r.height + 'px';
    return r2(r);
  }

  function arcFrames(dx, dy, arc, rot, scale) {
    return [
      { transform: 'translate(0px,0px) rotate(0deg) scale(1)', offset: 0, easing: 'cubic-bezier(.25,.05,.35,1)' },
      { transform: `translate(${(dx * 0.5).toFixed(1)}px, ${(dy * 0.5 - arc).toFixed(1)}px) rotate(${(rot * 0.55).toFixed(1)}deg) scale(${(1 + (scale - 1) * 0.5).toFixed(3)})`, offset: 0.5, easing: 'cubic-bezier(.4,0,.6,1)' },
      { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) rotate(${rot}deg) scale(${scale.toFixed(3)})`, offset: 1 }
    ];
  }

  async function animateFloat(el, to, o) {
    o = o || {};
    const from = reanchor(el);
    const dx = to.left - from.left, dy = to.top - from.top;
    const scale = to.width ? (to.width / from.width) : 1;
    const arc = (o.arc != null) ? o.arc : Math.min(110, Math.max(26, Math.abs(dx) * 0.1 + Math.abs(dy) * 0.2));
    const rot = o.rot || 0;
    const dur = o.duration || 280;
    const anim = el.animate(arcFrames(dx, dy, arc, rot, scale), { duration: dur, fill: 'forwards' });
    try { await anim.finished; } catch (e) { /* noop */ }
    return r2(el.getBoundingClientRect());
  }

  // ---------- 엄지·검지 손끝 핀치 (내 패 클릭 시 집어서 던지기) ----------
  const HAND_SIZE = 92, HAND_AX = 20 / 120, HAND_AY = 88 / 120;
  const PINCH_SVG = '<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<defs><linearGradient id="ph-sk" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f8d6b0"/><stop offset="1" stop-color="#e3ab78"/></linearGradient></defs>' +
    '<g stroke="#2b1a10" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round" fill="url(#ph-sk)">' +
    '<path d="M120 10 C98 10 70 26 42 52 C30 63 18 74 18 84 C18 94 30 98 40 92 C52 84 70 66 90 52 C102 44 112 42 120 42 Z"/>' +
    '<path d="M120 84 C98 80 72 74 44 80 C32 83 22 88 22 96 C22 104 34 108 46 104 C66 98 92 100 120 104 Z" fill="#e8b280"/>' +
    '</g>' +
    '<path d="M27 79 C32 73 39 75 42 81" fill="none" stroke="#c1855a" stroke-width="2.4" stroke-linecap="round"/>' +
    '<path d="M31 97 C36 94 41 95 44 99" fill="none" stroke="#c1855a" stroke-width="2.4" stroke-linecap="round"/>' +
    '<path d="M76 46 C80 50 82 55 84 61" fill="none" stroke="#b97e54" stroke-width="2" stroke-linecap="round" opacity=".7"/>' +
    '<path d="M78 86 C82 86 86 87 90 89" fill="none" stroke="#b97e54" stroke-width="2" stroke-linecap="round" opacity=".7"/>' +
    '</svg>';

  function makePinchHand(anchor) {
    const el = document.createElement('div');
    el.className = 'pinch-hand';
    el.innerHTML = PINCH_SVG;
    el.style.left = (anchor.x - HAND_SIZE * HAND_AX) + 'px';
    el.style.top = (anchor.y - HAND_SIZE * HAND_AY) + 'px';
    el.style.opacity = '0';
    animLayerEl().appendChild(el);
    return el;
  }

  function handIn(hand) {
    const a = hand.animate([
      { transform: 'translate(74px,-64px) rotate(-16deg) scale(.86)', opacity: 0, offset: 0, easing: 'cubic-bezier(.2,.8,.3,1)' },
      { transform: 'translate(0px,0px) rotate(0deg) scale(1.05)', opacity: 1, offset: .78, easing: 'cubic-bezier(.3,.1,.4,1)' },
      { transform: 'translate(-2px,2px) rotate(2deg) scale(.97)', opacity: 1, offset: 1 }
    ], { duration: TIMING.pinchIn, fill: 'forwards' });
    return a.finished.catch(() => {});
  }

  function handOut(hand) {
    reanchor(hand);
    const ex = hand.animate([
      { transform: 'translate(0px,0px) rotate(0deg) scale(1)', opacity: 1, offset: 0, easing: 'cubic-bezier(.35,0,.8,.5)' },
      { transform: 'translate(58px,74px) rotate(20deg) scale(.86)', opacity: 0, offset: 1 }
    ], { duration: TIMING.handExit, fill: 'forwards' });
    const kill = () => { try { hand.remove(); } catch (e) { /* noop */ } };
    try { ex.finished.then(kill).catch(kill); } catch (e) { kill(); }
  }

  /* 한 스텝의 카드 이동을 처음부터 끝까지 연속으로 보여 준다.
     손패 → 바닥(착!) → 더미 3D 뒤집기(확인) → 짝 하이라이트(쪽!) → 먹은 패 구역으로 곡선 비행(쏙!) */
  async function playStepAnimation(actor, vis, capsBefore) {
    const info = { matchSounded: false, preSounded: new Set(), landedIds: [], actor: actor, keepEl: null };
    if (!state) return info;
    const other = actor === 'user' ? 'ai' : 'user';
    const evTypes = state.lastEvents.map(e => e.type);
    const handLost = vis.hands[actor].filter(id => !state.hands[actor].includes(id));
    const gainedAll = state.captured[actor].slice(capsBefore[actor]);
    const stolen = gainedAll.filter(id => vis.captured[other].includes(id));
    const capturedNow = gainedAll.filter(id => !vis.captured[other].includes(id));
    const finalHas = id => state.captured[actor].includes(id) || state.captured[other].includes(id) || state.floor.includes(id) ||
      !!(state.pending && (state.pending.drawn === id || (state.pending.options || []).includes(id)));
    const drawnId = (vis.deckTop && vis.deckLen > 0 && finalHas(vis.deckTop) && !vis.floor.includes(vis.deckTop) && !vis.hands[actor].includes(vis.deckTop) && !vis.hands[other].includes(vis.deckTop)) ? vis.deckTop : null;
    const pendingNow = (state.pending && state.pending.kind === 'selectFloor' && state.phase === (actor === 'user' ? 'user-select' : 'ai-select')) ? state.pending : null;
    const pendingGroup = pendingNow ? [pendingNow.drawn, ...pendingNow.options] : null;

    if (REDUCED_MOTION) {
      if (stagedDrawn) clearAnimLayer();
      if (handLost.length) Snd.playSlap();
      return info;
    }

    const floorEl = $('floor');
    const floats = new Map();
    if (stagedDrawn && stagedDrawn.el) floats.set(stagedDrawn.id, stagedDrawn.el);

    // 1) 손패(또는 AI 손패) → 바닥 : 실제 앞면 이미지 그대로 날아와 착!
    if (handLost.length) {
      const srcEls = [];
      if (actor === 'user') {
        handLost.forEach(id => { const e = document.querySelector(`#myHand .card[data-card="${id}"]`); if (e) srcEls.push(e); });
      } else {
        const backs = Array.from(document.querySelectorAll('#aiHand .back'));
        for (let i = 0; i < handLost.length; i++) { const e = backs[backs.length - 1 - i]; if (e) srcEls.push(e); }
      }
      const srcRects = srcEls.map(e => r2(e.getBoundingClientRect()));
      const flRect = floorEl.getBoundingClientRect();
      const floorCards = Array.from(floorEl.querySelectorAll('.card'));
      const firstC = floorCards[0] ? floorCards[0].getBoundingClientRect() : null;
      const lastC = floorCards.length ? floorCards[floorCards.length - 1].getBoundingClientRect() : null;
      const cw = firstC ? firstC.width : 78, ch = firstC ? firstC.height : 117;
      const gap = 8;
      const items = [];
      for (let i = 0; i < handLost.length; i++) {
        const id = handLost[i];
        if (!srcRects[i]) continue;
        const el = makeFloatCard(id, srcRects[i], false);   // 플로팅 카드를 먼저 같은 틱에 만든 뒤 원본 숨김 → 깜빡임 0
        floats.set(id, el);
        const same = vis.floor.find(fid => D.byId[fid].month === D.byId[id].month);
        const sameEl = same ? floorEl.querySelector(`.card[data-floor="${same}"]`) : null;
        let to;
        if (sameEl && handLost.length === 1) {
          const r = sameEl.getBoundingClientRect();
          to = { left: r.left + 8, top: r.top - 5, width: cw, height: ch };
        } else if (lastC) {
          let left = lastC.right + gap + i * (cw + gap);
          let top = lastC.top;
          if (left + cw > flRect.right - 6) { left = (firstC ? firstC.left : flRect.left) + i * (cw + gap); top = lastC.bottom + gap; }
          to = { left, top, width: cw, height: ch };
        } else {
          to = { left: flRect.left + flRect.width / 2 - cw / 2 + (i - (handLost.length - 1) / 2) * (cw * 0.7), top: flRect.top + flRect.height / 2 - ch / 2, width: cw, height: ch };
        }
        el.style.zIndex = String(30 + i);
        items.push({ id, el, to, i });
      }
      srcEls.forEach(e => e.classList.add('leaving'));
      if (actor === 'user' && items.length === 1) {
        /* 내 패 클릭: 엄지·검지 손끝이 패 우상단을 휙 집어(95ms) → 집은 채 함께 바닥으로(235ms) 착! → 튕겨 퇴장(135ms) */
        const cardEl = items[0].el, to = items[0].to;
        const sr = srcRects[0];
        const hand = makePinchHand({ x: sr.left + sr.width * 0.86, y: sr.top + sr.height * 0.09 });
        await handIn(hand);
        const from = reanchor(cardEl);
        const dx = to.left - from.left, dy = to.top - from.top;
        const scale = to.width / from.width;
        const arc = 26, rot = 4;
        const ca = cardEl.animate(arcFrames(dx, dy, arc, rot, scale), { duration: TIMING.pinchFly, fill: 'forwards' });
        const ha = hand.animate(arcFrames(dx, dy, arc, rot, 1), { duration: TIMING.pinchFly, fill: 'forwards' });
        try { await Promise.all([ca.finished, ha.finished]); } catch (e) { /* noop */ }
        Snd.playSlap();
        reanchor(cardEl);
        handOut(hand);
      } else {
        const jobs = items.map(it => (async () => { if (it.i) await sleep(it.i * 70); await animateFloat(it.el, it.to, { duration: TIMING.playFly, arc: 30 + it.i * 6, rot: (it.i % 2 ? -7 : 7) }); })());
        await Promise.all(jobs);
        Snd.playSlap();
      }
    }

    // 2) 중앙 더미 3D 뒤집기(rotateY 180→0) → 앞면 확인 → 바닥으로 이동
    if (drawnId) {
      const deckEl = $('deck');
      const dr = deckEl.getBoundingClientRect();
      const el = makeFloatCard(drawnId, r2(dr), true);
      floats.set(drawnId, el);
      el.style.zIndex = '36';
      const flip = el.querySelector('.flip3d');
      if (flip) {
        const fa = flip.animate([{ transform: 'rotateY(180deg)' }, { transform: 'rotateY(0deg)' }], { duration: TIMING.flip, easing: 'cubic-bezier(.3,.1,.4,1)', fill: 'forwards' });
        try { await fa.finished; } catch (e) { /* noop */ }
      } else { await sleep(200); }
      Snd.play('flip');
      await sleep(TIMING.flipHold);   // 앞면 확인 정지
      const flRect = floorEl.getBoundingClientRect();
      const floorCards = Array.from(floorEl.querySelectorAll('.card:not(.leaving)'));
      const firstC = floorCards[0] ? floorCards[0].getBoundingClientRect() : null;
      const lastC = floorCards.length ? floorCards[floorCards.length - 1].getBoundingClientRect() : null;
      const cw = firstC ? firstC.width : 78, ch = firstC ? firstC.height : 117;
      const same = vis.floor.find(fid => D.byId[fid].month === D.byId[drawnId].month && floorEl.querySelector(`.card[data-floor="${fid}"]:not(.leaving)`));
      const pf = handLost.length ? floats.get(handLost[0]) : null;
      let to;
      if (same) {
        const r = floorEl.querySelector(`.card[data-floor="${same}"]`).getBoundingClientRect();
        to = { left: r.left + 8, top: r.top - 6, width: cw, height: ch };
      } else if (pf && D.byId[handLost[0]].month === D.byId[drawnId].month) {
        const r = pf.getBoundingClientRect();
        to = { left: r.left + 8, top: r.top - 6, width: cw, height: ch };
      } else {
        const base = pf ? r2(pf.getBoundingClientRect()) : (lastC ? r2(lastC) : null);
        if (base) {
          let left = base.left + base.width + 8, top = base.top;
          if (left + cw > flRect.right - 6) { left = (firstC ? firstC.left : flRect.left) + 8; top = base.top + base.height + 8; }
          to = { left, top, width: cw, height: ch };
        } else {
          to = { left: flRect.left + flRect.width / 2 - cw / 2 + 14, top: flRect.top + flRect.height / 2 - ch / 2, width: cw, height: ch };
        }
      }
      el.style.zIndex = '38';
      await animateFloat(el, to, { duration: TIMING.drawnFly, arc: 46, rot: 6 });
    }

    // 3) 짝 맞음 : 밝은 금빛 테두리 + 살짝 확대(1.12)로 ~420ms 정지 + 쪽!/짝!
    const highlightIds = (pendingGroup && pendingGroup.length >= 2) ? pendingGroup.slice()
      : (capturedNow.length >= 2 && !evTypes.some(t => t === 'shake' || t === 'bomb') ? capturedNow.slice() : []);
    const hlSet = new Set(highlightIds);
    if (hlSet.size) {
      await sleep(140);
      hlSet.forEach(id => {
        const fl = floats.get(id);
        if (fl) fl.classList.add('match-glow');
        else { const dc = floorEl.querySelector(`.card[data-floor="${id}"]`); if (dc) dc.classList.add('match-glow'); }
      });
      if (evTypes.includes('jjeok')) { Snd.playJjok(); info.preSounded.add('jjeok'); info.matchSounded = true; }
      else if (evTypes.includes('ddadak')) { Snd.playMatch(); info.preSounded.add('ddadak'); info.matchSounded = true; }
      else if (pendingGroup) { Snd.playMatch(); info.matchSounded = true; }
      else if (!evTypes.some(t => t === 'jappuk' || t === 'ppeokTake')) { Snd.playMatch(); info.matchSounded = true; }
      await sleep(TIMING.matchHold);
    }

    // 4) 먹은 패(2~4장 + 뺏은 피) → 족보별 제 칸(광/고도리/열끗/홍단/청단/초단/기타띠/피)으로 곡선 비행 → 쏙!
    const flyOrder = capturedNow.concat(stolen);
    if (flyOrder.length) {
      const slotsEl = actor === 'user' ? $('myCapSlots') : $('aiCapSlots');
      const sr0 = slotsEl.getBoundingClientRect();
      const cs = getComputedStyle(document.documentElement);
      const tw = parseFloat(cs.getPropertyValue('--cap-w')) || 34;
      const th = tw * 1.5;
      const seenInSlot = {};
      const jobs = [];
      flyOrder.forEach((id, i) => {
        let el = floats.get(id);
        if (!el) {
          const dc = floorEl.querySelector(`.card[data-floor="${id}"]`);
          let src = null;
          if (dc) { src = r2(dc.getBoundingClientRect()); dc.classList.add('leaving'); }
          else if (vis.captured[other].includes(id)) {
            const os = (other === 'user' ? $('myCapSlots') : $('aiCapSlots')).getBoundingClientRect();
            src = { left: os.left + 8, top: os.top + (os.height - th) / 2, width: tw, height: th };
          }
          if (!src) return;
          el = makeFloatCard(id, src, false);
          floats.set(id, el);
        }
        el.classList.remove('match-glow');
        el.style.zIndex = String(50 + i);
        const key = capGroupOf(id, actor);
        const slotEl = slotsEl.querySelector(`.cap-slot[data-slot="${key}"]`);
        const slotStrip = slotEl ? slotEl.querySelector('.slot-strip') : null;
        const sr = slotStrip ? slotStrip.getBoundingClientRect() : sr0;
        const existing = slotStrip ? slotStrip.querySelectorAll('.thumb').length : 0;
        const k = seenInSlot[key] || 0;
        seenInSlot[key] = k + 1;
        const maxLeft = Math.max(sr.left, sr.right - tw - 1);
        let left = sr.left + (existing + k) * (tw * 0.86);
        if (left > maxLeft) left = Math.max(sr.left, maxLeft - Math.min(k, 2) * (tw * 0.4));
        const to = { left, top: sr.top + Math.max(0, (sr.height - th) / 2), width: tw, height: th };
        jobs.push((async () => {
          if (i) await sleep(i * 70);
          await animateFloat(el, to, { duration: TIMING.captureFly, arc: 90 + i * 16, rot: (i % 2 ? -12 : 12) });
        })());
      });
      await Promise.all(jobs);
      Snd.play('select');
      info.landedIds = flyOrder.slice();
    }

    // 바닥 2장 중 선택 대기 : 뒤집은 패만 바닥에 남겨 두고 나머지 플로팅은 정리
    if (pendingGroup) {
      floats.forEach((el, id) => { if (id !== drawnId) el.remove(); });
      const kept = drawnId ? floats.get(drawnId) : null;
      if (kept) { stagedDrawn = { id: drawnId, el: kept, rect: r2(kept.getBoundingClientRect()) }; info.keepEl = kept; }
    }
    return info;
  }

  function cleanupAnim(anim) {
    const layer = animLayerEl(); if (!layer) return;
    const keep = anim && anim.keepEl;
    Array.from(layer.children).forEach(ch => { if (ch !== keep) ch.remove(); });
    if (!keep) stagedDrawn = null;
    else layer.appendChild(keep);
    document.querySelectorAll('.leaving').forEach(e => e.classList.remove('leaving'));
    document.querySelectorAll('.match-glow').forEach(e => e.classList.remove('match-glow'));
  }

  function markLanded(anim) {
    const end = Date.now() + 900;
    anim.landedIds.forEach(id => { justInUntil[id] = end; });
    anim.landedIds.forEach(id => {
      document.querySelectorAll(`.thumb[data-id="${id}"]`).forEach(el => {
        el.classList.remove('just-in'); void el.offsetWidth; el.classList.add('just-in');
      });
    });
    setTimeout(() => { anim.landedIds.forEach(id => { if (justInUntil[id] === end) delete justInUntil[id]; }); }, 940);
    const sp = anim.actor === 'user' ? $('scorePanel') : $('aiScoreText');
    if (sp) { sp.classList.remove('bump'); void sp.offsetWidth; sp.classList.add('bump'); setTimeout(() => sp.classList.remove('bump'), 700); }
  }

  /* 점수 변화 시 "+N점" 살짝 팝 */
  function showScorePop(actor, delta) {
    if (!delta) return;
    const anchor = actor === 'user' ? $('scorePanel') : $('aiScoreText');
    if (!anchor) return;
    const r = anchor.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = 'score-pop ' + (actor === 'user' ? 'me' : 'ai');
    el.textContent = '+' + delta + '점';
    el.style.left = Math.round(r.left + r.width / 2) + 'px';
    el.style.top = Math.round(actor === 'user' ? r.top - 4 : r.bottom + 18) + 'px';
    document.body.appendChild(el);
    setTimeout(() => { try { el.remove(); } catch (e) { /* noop */ } }, 1150);
  }

  // ---------- 고(GO) 연출 ----------
  async function playGoSpectacle(level, actor, opts) {
    opts = opts || {};
    const lv = Math.max(1, Math.min(5, level));
    const bCls = 'go-' + Math.min(4, lv);
    shakeTable(lv >= 3 ? 3 : lv === 2 ? 2 : 1);
    if (lv >= 3) edgeFlash();
    Snd.play('go', lv);
    Snd.playGoNeigh();   /* GO! 말울음 — 버퍼가 없으면 위 go() 합성음이 그대로 폴백 */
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
  function capCounts() { return { user: state.captured.user.length, ai: state.captured.ai.length }; }

  async function presentEvents(events, preSounded) {
    const simple = {
      jjeok: ['쪽!', 'jjeok'], ddadak: ['따닥!', 'ddadak'], ppuk: ['뻑!', 'ppuk'],
      jappuk: ['자뻑!', 'jappuk'], ppeokTake: ['뻑 먹기!', 'ppuk'], sweep: ['싹쓸이!', 'sweep'],
      shake: ['흔들기!', 'shake'], bomb: ['폭탄!', 'bomb'], godori: ['고도리! +5점', 'godori']
    };
    for (const ev of events) {
      if (ev.type === 'go') { await playGoSpectacle(ev.level, ev.actor); continue; }
      if (ev.type === 'bigjunk') {
        /* 5광 · 홍단/청단/초단 큰 족보 — 말울음 (버퍼 실패 시 고도리 합성 팡파레 폴백) */
        if (!Snd.playGoNeigh()) Snd.play('godori');
        await bannerHTML(ev.text, TIMING.banner, 'small go-2');
        continue;
      }
      const m = simple[ev.type];
      if (!m) continue;
      if (!preSounded || !preSounded.has(ev.type)) Snd.play(m[1]);
      if (ev.type === 'bomb') { shakeTable(2); }
      /* 말울음 훅 — 소리 OFF·로딩 실패면 위 기존 합성음이 그대로 폴백 */
      if (ev.type === 'godori') Snd.playGoNeigh();
      else if (ev.type === 'sweep' || ev.type === 'ddadak' || ev.type === 'bomb') Snd.playShortWhinny();
      else if (ev.type === 'ppuk') Snd.playPpukSnort();
      await bannerHTML(m[0], TIMING.banner, ev.type === 'godori' ? 'small go-2' : 'small');
    }
  }

  async function afterStep(beforeEval, capsBefore, anim) {
    const events = state.lastEvents.slice();
    const after = evalAll();
    ['user', 'ai'].forEach(who => {
      if (after[who].godori && !beforeEval[who].godori) events.push({ type: 'godori', actor: who });
    });
    /* 5광 · 홍단/청단/초단 완성 — 큰 족보 말울음 (고도리와 같이 나면 한 번만) */
    if (!events.some(e => e.type === 'godori')) {
      const big = [];
      ['user', 'ai'].forEach(who => {
        if (after[who].gwangCount === 5 && beforeEval[who].gwangCount < 5) big.push('5광! +15점');
        if (after[who].hongdan && !beforeEval[who].hongdan) big.push('홍단! +3점');
        if (after[who].cheongdan && !beforeEval[who].cheongdan) big.push('청단! +3점');
        if (after[who].chodan && !beforeEval[who].chodan) big.push('초단! +3점');
      });
      if (big.length) events.push({ type: 'bigjunk', text: big[0] });
    }
    renderAll();
    cleanupAnim(anim);
    if (anim && anim.landedIds && anim.landedIds.length) {
      /* 도착한 카드가 들어간 족보 칸(광/고도리/열끗/홍단/청단/초단/기타띠/피)에 골드·에메랄드 펄스 */
      new Set(anim.landedIds.map(id => capGroupOf(id, anim.actor))).forEach(key => pulseSlot(anim.actor, key));
      markLanded(anim);
    }
    if (anim && anim.actor) {
      const delta = after[anim.actor].basic - beforeEval[anim.actor].basic;
      if (delta > 0) {
        if (!(anim.landedIds && anim.landedIds.length)) markLanded(anim);
        showScorePop(anim.actor, delta);
      }
    }
    /* 같은 그림 맞음(일반 획득) — 애니메이션이 이미 쪽!/짝! 소리를 냈으면 건너뛴다 */
    if (capsBefore && !(anim && anim.matchSounded)) {
      const gained = state.captured.user.length > capsBefore.user || state.captured.ai.length > capsBefore.ai;
      const ownSfx = events.some(e => e.type === 'jjeok' || e.type === 'ddadak' || e.type === 'ppuk' || e.type === 'jappuk' || e.type === 'ppeokTake' || e.type === 'shake' || e.type === 'bomb');
      if (gained && !ownSfx) Snd.playMatch();
    }
    await presentEvents(events, anim && anim.preSounded);
    await drive();
  }

  async function performAction(actor, fn) {
    if (!state) return;
    const vis = visSnapshot();
    const before = evalAll();
    const capsBefore = capCounts();
    let ok = true;
    try { fn(); } catch (err) { console.error(err); ok = false; }
    if (!ok) { animBusy = false; renderAll(); return; }
    await finishStep(actor, vis, before, capsBefore);
  }

  async function finishStep(actor, vis, before, capsBefore) {
    animBusy = true;
    let anim = null;
    try { anim = await playStepAnimation(actor, vis, capsBefore); }
    catch (err) { console.error(err); cleanupAnim(null); }
    animBusy = false;
    await afterStep(before, capsBefore, anim);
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
    await sleep(TIMING.aiThink);
    if (!state || state.phase !== 'ai-turn') { aiLock = false; return; }
    const mv = AI.chooseMove(state);
    if (!mv) { aiLock = false; return; }
    const vis = visSnapshot();
    const before = evalAll();
    const capsBefore = capCounts();
    try {
      if (mv.type === 'card') E.playCard(state, 'ai', mv.cardId);
      else if (mv.type === 'bomb') E.declareBomb(state, 'ai', mv.month);
      else if (mv.type === 'shake') E.declareShake(state, 'ai', mv.month);
      else if (mv.type === 'bombTurn') E.playBombTurn(state, 'ai');
    } catch (err) { console.error(err); }
    aiLock = false;
    await finishStep('ai', vis, before, capsBefore);
  }

  async function aiSelect() {
    aiLock = true;
    await sleep(TIMING.aiSelect);
    const pick = AI.chooseFloor(state);
    const vis = visSnapshot();
    const before = evalAll();
    const capsBefore = capCounts();
    try { E.chooseFloorCard(state, pick); } catch (err) { console.error(err); }
    aiLock = false;
    await finishStep('ai', vis, before, capsBefore);
  }

  async function aiDecide() {
    aiLock = true;
    renderAll();   /* 상단 상태 배지: 🤔 레드마 AI가 고/스톱 고민 중… (펄스 강조) */
    /* 3점 기준 고/스톱 고민 — 최소 ~1초(950~1100ms)는 고민 배지를 보여 준다 (TIMING 값은 그대로) */
    await sleep(Math.max(TIMING.aiDecide, 1000));
    if (!state || state.phase !== 'ai-decide') { aiLock = false; return; }
    const choice = AI.chooseGoStop(state);
    const before = evalAll();
    try { E.decideGoStop(state, 'ai', choice); } catch (err) { console.error(err); }
    aiLock = false;
    if (choice === 'stop') {
      /* AI 스톱! — 배너 후 결과 모달 */
      Snd.play('stop');
      await bannerHTML('스톱!', TIMING.banner, 'small');
    }
    /* AI 가 고를 골랐으면 lastEvents의 go 이벤트 → presentEvents → playGoSpectacle(level, 'ai') */
    await afterStep(before);
  }

  // ---------- 사용자 조작 (원클릭 즉시 내기) ----------
  function onHandClick(cardId) {
    if (!state || animBusy || state.phase !== 'user-turn') return;
    if (!state.hands.user.includes(cardId)) return;
    performAction('user', () => E.playCard(state, 'user', cardId));
  }

  async function doShake(month) {
    if (animBusy || state.phase !== 'user-turn') return;
    await performAction('user', () => E.declareShake(state, 'user', month));
  }
  async function doBomb(month) {
    if (animBusy || state.phase !== 'user-turn') return;
    await performAction('user', () => E.declareBomb(state, 'user', month));
  }
  async function doBombTurn() {
    if (animBusy || state.phase !== 'user-turn') return;
    await performAction('user', () => E.playBombTurn(state, 'user'));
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
        if (animBusy || state.phase !== 'user-select') return;
        closeOverlay('ovSelect');
        await performAction('user', () => E.chooseFloorCard(state, id));
      });
    });
    openOverlay('ovSelect');
  }

  // ---------- 고/스톱 모달 ----------
  /* 팝업 안 상대(레드마 AI) 요약 카드 — 흐린 배경 뒤 상대 상태 + 박 위험 배지 */
  function decideOppHTML(me) {
    if (!state) return '';
    const op = E.evaluate(state, 'ai');
    const goN = state.goCount.ai;
    const line = `상대(레드마 AI): ${op.basic}점 · 광 ${op.gwangCount} · 열 ${op.yeolkCount} · 띠 ${op.ttiCount} · 피 ${op.piCount}장` + (goN ? ` · ${goN}고` : '');
    const risks = [];
    if (me.gwangScore > 0 && op.gwangCount === 0) risks.push('광박 가능');
    if (me.piScore > 0 && op.piCount >= 1 && op.piCount <= 7) risks.push('피박 가능');
    if (goN > 0) risks.push('고박 주의');
    return `<div class="opp-line">${line}</div>` +
      (risks.length ? `<div class="opp-risk">${risks.map(r => `<span class="opp-badge">${r}</span>`).join('')}</div>` : '');
  }

  function showDecideModal() {
    const ev = E.evaluate(state, 'user');
    const g = state.goCount.user;
    $('decideScore').textContent = ev.basic;
    $('decideBd').innerHTML = ev.breakdown.map(b => `<span class="bd">${b.label} <b>+${b.pts}</b></span>`).join('') || '<span class="bd none">족보 없음</span>';
    $('decideOppInfo').innerHTML = decideOppHTML(ev);
    $('decideTitle').textContent = g === 0 ? '고! 아니면 스톱!' : g + '고! — 또 갈까요, 이번에 스톱?';
    const nextG = g + 1;
    const nextBonus = Math.min(nextG, 3);
    const nextMult = nextG >= 3 ? ' · ×' + Math.pow(2, nextG - 2) + '배' : '';
    $('btnGo').innerHTML = `고! <small>${nextG}고 · +${nextBonus}점${nextMult}</small>`;
    const stopTotal = (ev.basic + Math.min(g, 3)) * (g >= 3 ? Math.pow(2, g - 2) : 1);
    $('btnStop').innerHTML = `스톱! <small>지금 이기면 ${stopTotal}점${g ? ' (' + g + '고 반영)' : ''}</small>`;
    $('decideNote').textContent = g === 0
      ? '기본 3점 이상이면 고/스톱! 스톱하면 바로 승리합니다. 고를 부르면 배수·가산이 커지지만, 한 번 더 점수를 올려야 다시 고/스톱을 고를 수 있습니다.'
      : '기본 3점 이상 · 지금 기본점수가 직전 고(' + state.lastGoBase.user + '점)보다 높아야 다시 고/스톱을 고를 수 있습니다. 상대가 먼저 스톱하면 고박 ×2!';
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
        /* 스톱! 승리 / 판 승리 — 벨+말울음 (버퍼 실패 시 기존 win 합성음 폴백), 패배는 기존 lose */
        if (r.winner === 'user') { if (!Snd.playStopWin()) Snd.play('win'); } else Snd.play('lose');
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
    /* 한 번 클릭/탭 = 바로 선택·적용·닫기 (결과 화면에서 열렸으면 그 난이도로 새 판 시작) */
    $('diffPick').querySelectorAll('.diff-card').forEach(b => {
      b.addEventListener('click', () => {
        const d = b.dataset.d;
        setDifficulty(d);
        Snd.play('click');
        closeOverlay('ovDiff');
        const startNow = pendingDiffStart;
        pendingDiffStart = false;
        if (startNow && state) { closeOverlay('ovResult'); startRound(); }
        toast('난이도 ' + difficulty + ' · 승리 +' + DIFF_BASE[difficulty] + 'P');
      });
    });
    openOverlay('ovDiff');
  }
  $('btnDiffCancel').addEventListener('click', () => {
    closeOverlay('ovDiff');
    if (pendingDiffStart && state) { openOverlay('ovResult'); }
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
            <li>기본 점수 <b>3점 이상</b>이면 턴이 끝날 때마다 <b>고</b>(계속) 또는 <b>스톱</b>(승리)을 고릅니다. 더미와 손패가 모두 떨어지면 마지막 행동자의 점수가 3점 이상일 때만 승리, 아니면 나가리(다음 판 ×2)입니다.</li>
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
            <li><span class="kbd">뻑</span> 바닥 1장 + 손패 1장으로 먹은 뒤 뒤집은 패가 같은 월이면 3장을 바닥에 남깁니다. <span class="kbd">자뻑</span>은 뻑을 낸 사람이 그 4번째 패를 가져가 <b>피 2장</b>, 남이 가져가면(<span class="kbd">뻑 먹기</span>) <b>피 1장</b>을 뺏습니다. 뻑을 3번 내면 <b>3뻑 승리</b>(기본 7점)입니다.</li>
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
            <li>기본 <b>3점 이상</b>부터 턴이 끝날 때마다 고/스톱을 고르며, 1고 <b>+1점</b> · 2고 <b>+2점</b> · 3고 이상 <b>+3점</b>에 <b>×2^(고−2)</b> (3고 ×2 · 4고 ×4 · 5고 ×8).</li>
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

  // ---------- 전체화면 / 원래대로(ESC) ----------
  /* 진짜 Fullscreen API 우선 — 미지원(아이폰 Safari 등)이나 iframe 권한 없음이면 CSS 풀스크린 fallback */
  let fsFallback = false;
  function fsEl() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function isFsActive() { return !!fsEl() || fsFallback; }
  function applyFsUI() {
    const b = $('btnFs'); if (!b) return;
    const on = isFsActive();
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.setAttribute('aria-label', on ? '전체화면 해제' : '전체화면');
    b.setAttribute('title', on ? '원래대로 (ESC)' : '전체화면');
  }
  function setFsFallback(on) {
    fsFallback = !!on;
    document.body.classList.toggle('is-fs-fallback', fsFallback);
    applyFsUI();
  }
  function exitFs() {
    if (fsEl()) {
      try {
        const ex = document.exitFullscreen || document.webkitExitFullscreen;
        if (ex) { const r = ex.call(document); if (r && r.catch) r.catch(() => {}); }
      } catch (e) { /* noop */ }
    }
    if (fsFallback) setFsFallback(false);
    applyFsUI();
  }
  function enterFs() {
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    const enabled = document.fullscreenEnabled !== false && document.webkitFullscreenEnabled !== false;
    if (typeof req === 'function' && enabled) {
      let p = null;
      try { p = req.call(el); } catch (e) { setFsFallback(true); return; }
      if (p && typeof p.then === 'function') {
        p.then(() => applyFsUI()).catch(() => setFsFallback(true));
      } else {
        setTimeout(() => { if (!fsEl() && !fsFallback) setFsFallback(true); applyFsUI(); }, 260);
      }
      return;
    }
    setFsFallback(true);   /* 미지원/iframe 제한 → CSS 풀스크린 */
  }
  function toggleFs() { if (isFsActive()) exitFs(); else enterFs(); }
  ['fullscreenchange', 'webkitfullscreenchange'].forEach(ev => document.addEventListener(ev, () => {
    if (!fsEl() && fsFallback) setFsFallback(false);   /* ESC 등으로 API 전체화면 해제 → 상태 동기화 */
    applyFsUI();
  }));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && fsFallback) { e.preventDefault(); exitFs(); }   /* fallback에서도 ESC로 원래대로 */
  });

  // ---------- 그만하기 / 작별 ----------
  function leaveToHub() {
    exitFs();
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
    exitFs();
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
    exitFs();
    if (!IS_EMBED) return;                      /* 단독 페이지: ../../index.html#redgame 로 바로 이동 */
    ev.preventDefault();
    leaveToHub();
  });
  $('btnFs').addEventListener('click', () => { Snd.play('click'); toggleFs(); });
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
    if (!soundOn) entryBuglePending = false;   /* 소리 OFF — 대기 중인 입장 나팔도 취소 */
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
    scoredResult = null;
    animBusy = false;
    clearAnimLayer();
    meta._scoredFor = null; meta._pts = null;
    const seed = (Date.now() ^ (meta.round * 7919) ^ Math.floor(Math.random() * 1e9)) & 0x7fffffff;
    state = E.newGame({ starter: meta.starter, difficulty, seed, nagariCarry: meta.nagariCarry });
    renderAll();
    Snd.play('flip');
    playEntryBugleOnce();
    drive();
  }

  // ---------- 입장 나팔 ----------
  function playEntryBugleOnce() {
    if (!soundOn) { entryBuglePending = false; return; }
    if (Snd.isUnlocked() && Snd.horseState().loaded.entryBugle && Snd.playEntryBugle()) { entryBuglePending = false; return; }
    entryBuglePending = true;
    waitEntryBugleUnlock();
  }
  function waitEntryBugleUnlock() {
    if (!entryBuglePending || entryBugleWaiting) return;
    if (!soundOn) { entryBuglePending = false; return; }
    if (!Snd.isUnlocked()) return;   /* 아직 잠김 — 첫 클릭/터치에서 다시 불린다 */
    entryBugleWaiting = true;
    let tries = 0;
    (function tick() {
      tries++;
      if (!entryBuglePending) { entryBugleWaiting = false; return; }
      if (!soundOn) { entryBuglePending = false; entryBugleWaiting = false; return; }
      if (Snd.horseState().loaded.entryBugle) {
        if (Snd.playEntryBugle()) entryBuglePending = false;
        entryBugleWaiting = false;
        return;
      }
      if (tries > 100) { entryBugleWaiting = false; entryBuglePending = false; return; }   /* 로딩 실패 → 조용히 포기 */
      setTimeout(tick, 40);
    })();
  }

  // ---------- 내부 검증/연출 트리거 ----------
  window.__triggerGoDemo = function (level, opts) { return playGoSpectacle(level || 1, 'user', opts || {}); };
  window.__game = {
    get state() { return state; },
    startRound, setDifficulty, playGoSpectacle, render: renderAll,
    get meta() { return meta; },
    get points() { return loadPoints(); },
    get entryBuglePending() { return entryBuglePending; },
    get fsActive() { return isFsActive(); },
    get fsFallback() { return fsFallback; },
    exitFs,
    awardPoints,
    resetDemo() { window.GostopGallop.stop(); const el = $('banner'); el.className = ''; el.innerHTML = ''; }
  };

  // ---------- 부팅 ----------
  loadSettings();
  Snd.setEnabled(soundOn);
  applyTheme(); applySoundUI(); updateDiffUI();
  const onFirstGesture = () => { Snd.unlock(); waitEntryBugleUnlock(); };
  document.addEventListener('pointerdown', onFirstGesture, { capture: true, passive: true });
  ['touchstart', 'mousedown', 'click', 'keydown'].forEach(ev =>
    document.addEventListener(ev, onFirstGesture, { capture: true, passive: true })
  );
  window.addEventListener('resize', () => { if (window.GostopGallop) window.GostopGallop.resize(); });
  startRound();
})();
