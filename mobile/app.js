/* ============================================================
 *  Sono — lógica da app do telemóvel
 *
 *  Ideia principal: a app funciona SEMPRE a partir do estado
 *  guardado no telemóvel (localStorage). Cada ação é posta numa
 *  "fila" de operações que é enviada para o Supabase logo que
 *  haja internet. Assim o botão responde instantaneamente, mesmo
 *  em modo avião.
 * ============================================================ */
(function () {
  'use strict';

  /* ---------- Estado persistente ---------- */
  const KEYS = { current: 'sono.current', last: 'sono.last', queue: 'sono.queue' };
  const load = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
  const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

  const S = {
    current: load(KEYS.current, null), // { id, bedtime } enquanto estás a dormir
    last: load(KEYS.last, null),       // { wake_time, duration_minutes } da última noite
    queue: load(KEYS.queue, []),       // operações por enviar ao servidor
  };
  const persist = () => { save(KEYS.current, S.current); save(KEYS.last, S.last); save(KEYS.queue, S.queue); };

  /* Registos com menos de 2 min são considerados toques acidentais e são cancelados */
  const MIN_SESSION_MIN = 2;

  /* ---------- Elementos ---------- */
  const $ = (id) => document.getElementById(id);
  const btn = $('main-btn');
  const label = $('btn-label');
  const timerValue = $('timer-value');
  const lastNight = $('last-night');
  const statusPill = $('status');
  const toastEl = $('toast');
  const sheet = $('sheet');

  /* ---------- Formatação ---------- */
  function fmtDuration(min) {
    min = Math.max(0, Math.floor(min));
    return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}min`;
  }
  function sameDay(a, b) { return a.toDateString() === b.toDateString(); }
  function lastNightText() {
    if (!S.last || S.last.duration_minutes == null) return '';
    const wake = new Date(S.last.wake_time);
    const today = new Date();
    const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
    let when;
    if (sameDay(wake, today)) when = 'Ontem';                 // a noite de ontem para hoje
    else if (sameDay(wake, yesterday)) when = 'Anteontem';
    else when = wake.toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' });
    return `${when}: <strong>${fmtDuration(S.last.duration_minutes)}</strong>`;
  }

  /* ---------- Desenhar o ecrã ---------- */
  function render() {
    const sleeping = !!S.current;
    document.body.dataset.state = sleeping ? 'sleeping' : 'awake';
    label.textContent = sleeping ? 'Acordei' : 'Vou dormir';
    btn.setAttribute('aria-label', sleeping ? 'Acordei — terminar registo de sono' : 'Vou dormir — começar registo de sono');
    document.querySelector('meta[name="theme-color"]').content = sleeping ? '#3a1f3a' : '#070b1a';
    lastNight.innerHTML = lastNightText();
    tick();
    renderStatus();
  }

  function tick() {
    if (!S.current) return;
    timerValue.textContent = fmtDuration((Date.now() - new Date(S.current.bedtime)) / 60000);
  }

  function renderStatus() {
    const n = S.queue.length;
    let text = '';
    if (n > 0) text = navigator.onLine && !DB.forceOffline ? `A sincronizar… (${n})` : `Offline · ${n} por sincronizar`;
    else if (DB.isDemo) text = 'Modo demonstração';
    statusPill.hidden = !text;
    statusPill.textContent = text;
    statusPill.classList.toggle('warn', n > 0);
  }

  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
  }

  function vibrate(pattern) {
    // Android suporta; no iPhone (Safari) é ignorado sem erro
    if (navigator.vibrate) navigator.vibrate(pattern);
  }

  /* ---------- Ação principal ---------- */
  let busy = false;
  function onPress() {
    if (busy) return;               // evita toques duplos
    busy = true;
    setTimeout(() => (busy = false), 700);

    btn.classList.remove('pulse'); void btn.offsetWidth; btn.classList.add('pulse');
    label.classList.add('swap');    // esconde o texto durante a troca
    setTimeout(() => label.classList.remove('swap'), 200);

    const now = new Date().toISOString();

    if (!S.current) {
      // ---- Vou dormir ----
      const id = DB.uuid();
      S.current = { id, bedtime: now };
      enqueue({ op: 'save', row: { id, bedtime: now, wake_time: null } });
      vibrate(40);
      toast('Boa noite 🌙');
      hideSheet();
    } else {
      // ---- Acordei ----
      const { id, bedtime } = S.current;
      const minutes = Math.round((Date.parse(now) - Date.parse(bedtime)) / 60000);
      S.current = null;
      if (minutes < MIN_SESSION_MIN) {
        enqueue({ op: 'remove', id });
        vibrate([20, 40, 20]);
        toast('Registo cancelado');
      } else {
        S.last = { wake_time: now, duration_minutes: minutes };
        enqueue({ op: 'update', id, patch: { wake_time: now } });
        vibrate([30, 60, 30]);
        toast('Bom dia ☀️');
        setTimeout(() => showSheet(id), 650);
      }
    }
    setTimeout(render, 120); // deixa o "pulse" começar antes de trocar o estado
  }

  /* ---------- Pergunta opcional ---------- */
  let sheetFor = null, sheetTimer;
  function showSheet(id) {
    sheetFor = id;
    sheet.classList.add('show');
    sheet.setAttribute('aria-hidden', 'false');
    clearTimeout(sheetTimer);
    sheetTimer = setTimeout(hideSheet, 30000); // desaparece sozinha ao fim de 30 s
  }
  function hideSheet() {
    sheet.classList.remove('show');
    sheet.setAttribute('aria-hidden', 'true');
    sheetFor = null;
  }
  sheet.addEventListener('click', (e) => {
    const b = e.target.closest('[data-answer]');
    if (!b) return;
    const a = b.dataset.answer;
    if (a !== 'skip' && sheetFor) {
      enqueue({ op: 'update', id: sheetFor, patch: { fell_asleep_slowly: a === 'true' } });
      vibrate(15);
      toast('Guardado ✓');
    }
    hideSheet();
  });

  /* ---------- Fila offline + sincronização ---------- */
  function enqueue(op) {
    S.queue.push(op);
    persist();
    renderStatus();
    flush();
  }

  let flushing = false;
  async function flush() {
    if (flushing) return;
    flushing = true;
    try {
      while (S.queue.length) {
        const op = S.queue[0];
        try {
          if (op.op === 'save') await DB.save(op.row);
          else if (op.op === 'update') await DB.update(op.id, op.patch);
          else if (op.op === 'remove') await DB.remove(op.id);
        } catch (err) {
          if (DB.isNetworkError(err)) break;                       // sem net → tenta mais tarde
          console.warn('Operação rejeitada pelo servidor, a descartar:', op, err); // erro de dados
        }
        S.queue.shift();
        persist();
      }
    } finally {
      flushing = false;
      renderStatus();
    }
    if (!S.queue.length) refreshFromServer();
  }

  /**
   * Vai buscar o estado ao servidor (ex.: se editaste/terminaste a noite no PC).
   * Só é feito quando já não há nada por enviar, para não perder ações offline.
   */
  async function refreshFromServer() {
    if (S.queue.length) return;
    try {
      const [open, last] = await Promise.all([DB.getOpen(), DB.getLastCompleted()]);
      if (S.queue.length) return; // entretanto houve um clique
      S.current = open ? { id: open.id, bedtime: open.bedtime } : null;
      if (last) S.last = { wake_time: last.wake_time, duration_minutes: last.duration_minutes ?? DB.durationOf(last) };
      persist();
      render();
    } catch (err) {
      /* sem internet: fica com o estado local */
    }
  }

  /* ---------- Estrelas de fundo ---------- */
  function makeStars() {
    const box = $('stars');
    for (let i = 0; i < 40; i++) {
      const s = document.createElement('i');
      s.style.left = Math.random() * 100 + '%';
      s.style.top = Math.random() * 65 + '%';
      s.style.animationDelay = (Math.random() * 4).toFixed(2) + 's';
      if (Math.random() > .8) { s.style.width = s.style.height = '3px'; }
      box.appendChild(s);
    }
  }

  /* ---------- Arranque ---------- */
  btn.addEventListener('click', onPress);
  window.addEventListener('online', flush);
  window.addEventListener('offline', renderStatus);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); flush(); } });
  setInterval(tick, 1000);
  setInterval(() => { if (!document.hidden) flush(); }, 60000); // tenta sincronizar a cada minuto
  // Em modo demonstração, reage a alterações feitas no dashboard (outra aba)
  DB.subscribe(() => { if (!S.queue.length) refreshFromServer(); });

  makeStars();
  render();
  flush();

  // Service worker → a app abre mesmo sem internet
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  // Exposto só para testes na consola do browser
  window.SonoApp = { state: S, flush, render };
})();
