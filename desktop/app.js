/* ============================================================
 *  Sono — dashboard do PC
 *
 *  Fluxo: carregar todas as sessões → calcular estatísticas →
 *  desenhar cartões, gráficos e tabela. Sempre que chega uma
 *  alteração em tempo real (Supabase Realtime), recarrega tudo.
 * ============================================================ */
(function () {
  'use strict';

  const GOAL_MIN = ((window.SONO_CONFIG || {}).GOAL_HOURS || 8) * 60;
  const MIN_7H = 7 * 60;

  const state = {
    rows: [],        // todas as sessões (mais recente primeiro)
    range: 7,        // período dos gráficos (dias)
    editingId: null, // id do registo em edição (null = novo)
    deletingId: null,
    lastLocal: 0,    // quando fizemos a última alteração neste PC
  };
  const charts = {};

  /* ============================================================
   *  Utilitários de datas e formatação
   * ============================================================ */
  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const startOfWeek = (d) => addDays(startOfDay(d), -((d.getDay() + 6) % 7)); // semana começa à segunda
  const startOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
  const minutesOf = (r) => r.duration_minutes ?? DB.durationOf(r);
  const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

  function fmtDur(min) {
    if (min == null || isNaN(min)) return '—';
    min = Math.round(min);
    const h = Math.floor(min / 60), m = min % 60;
    return `${h}h ${pad(m)}min`;
  }
  function fmtClock(minOfDay) {
    if (minOfDay == null) return '—';
    const m = ((Math.round(minOfDay) % 1440) + 1440) % 1440;
    return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  }
  function fmtNight(r) {
    // A "noite" é identificada pelo dia em que te deitaste (antes das 6h conta como a noite anterior)
    const d = new Date(new Date(r.bedtime).getTime() - 6 * 3600e3);
    const wd = shortWeekday(d);
    const mo = d.toLocaleDateString('pt-PT', { month: 'short' }).replace('.', '');
    return `${wd}, ${d.getDate()} ${mo}`; // ex.: "qui, 3 dez"
  }
  /** "seg", "ter", "qua"… (o browser às vezes devolve o nome completo) */
  const shortWeekday = (d) => d.toLocaleDateString('pt-PT', { weekday: 'long' }).slice(0, 3);
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ============================================================
   *  Estatísticas
   * ============================================================ */

  /** Agrupa as noites terminadas pelo dia em que acordaste. */
  function groupByDay(rows) {
    const map = new Map();
    for (const r of rows) {
      if (!r.wake_time) continue;
      const k = dayKey(new Date(r.wake_time));
      const e = map.get(k) || { total: 0, main: null, slow: false };
      const m = minutesOf(r);
      e.total += m;
      if (!e.main || m > minutesOf(e.main)) e.main = r; // a sessão mais longa do dia (ignora sestas)
      if (r.fell_asleep_slowly) e.slow = true;
      map.set(k, e);
    }
    return map;
  }

  /** Média (em minutos) dos dias com registo entre [from, to). */
  function avgBetween(byDay, from, to) {
    const vals = [];
    for (let d = new Date(from); d < to; d = addDays(d, 1)) {
      const e = byDay.get(dayKey(d));
      if (e) vals.push(e.total);
    }
    return { avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, n: vals.length };
  }

  function countSlowBetween(byDay, from, to) {
    let n = 0, total = 0;
    for (let d = new Date(from); d < to; d = addDays(d, 1)) {
      const e = byDay.get(dayKey(d));
      if (e) { total++; if (e.slow) n++; }
    }
    return { n, total };
  }

  /**
   * Hora média de deitar. Usa "minutos desde o meio-dia" para que
   * 23:30 e 00:30 deem média 00:00 (e não 12:00!).
   */
  function avgBedtime(rows) {
    const vals = rows.map((r) => {
      const d = new Date(r.bedtime);
      let m = d.getHours() * 60 + d.getMinutes();
      if (m < 12 * 60) m += 1440;
      return m;
    });
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }
  function avgWake(rows) {
    const vals = rows.map((r) => { const d = new Date(r.wake_time); return d.getHours() * 60 + d.getMinutes(); });
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }

  /** Noites seguidas com ≥ 7h (a atual e o recorde). */
  function streaks(byDay) {
    let d = startOfDay(new Date());
    if (!byDay.has(dayKey(d))) d = addDays(d, -1); // se hoje ainda não acordaste, começa em ontem
    let current = 0;
    while (byDay.has(dayKey(d)) && byDay.get(dayKey(d)).total >= MIN_7H) { current++; d = addDays(d, -1); }

    const keys = [...byDay.keys()].sort();
    let best = 0, run = 0, prev = null;
    for (const k of keys) {
      const ok = byDay.get(k).total >= MIN_7H;
      const consecutive = prev && dayKey(addDays(new Date(prev + 'T12:00'), 1)) === k;
      run = ok ? (consecutive ? run + 1 : 1) : 0;
      best = Math.max(best, run);
      prev = k;
    }
    return { current, best: Math.max(best, current) };
  }

  /* ============================================================
   *  Desenho: cartões de resumo
   * ============================================================ */
  function renderCards(byDay, done) {
    const now = new Date();
    const sow = startOfWeek(now), som = startOfMonth(now);

    const w = avgBetween(byDay, sow, addDays(sow, 7));
    $('s-week').textContent = fmtDur(w.avg);
    $('s-week-sub').textContent = w.n ? `${w.n} ${w.n === 1 ? 'noite registada' : 'noites registadas'}` : 'sem registos';

    const m = avgBetween(byDay, som, startOfMonth(addDays(som, 32)));
    $('s-month').textContent = fmtDur(m.avg);
    $('s-month-sub').textContent = cap(now.toLocaleDateString('pt-PT', { month: 'long' })) + (m.n ? ` · ${m.n} noites` : '');

    const since = addDays(now, -30);
    const recent = done.filter((r) => new Date(r.wake_time) >= since);
    $('s-bed').textContent = fmtClock(avgBedtime(recent));
    $('s-wake').textContent = fmtClock(avgWake(recent));

    const st = streaks(byDay);
    $('s-streak').textContent = `${st.current} ${st.current === 1 ? 'noite' : 'noites'}`;
    $('s-streak-sub').textContent = st.current >= 3 ? `🔥 Recorde: ${st.best}` : `Recorde: ${st.best}`;
  }

  /* ============================================================
   *  Desenho: comparações (▲▼ %)
   * ============================================================ */
  function cmpBlock(title, nowVal, prevVal, prevLabel, opts = {}) {
    const fmt = opts.fmt || fmtDur;
    let cls = 'flat', txt = '=';
    if (nowVal != null && prevVal) {
      const pct = ((nowVal - prevVal) / prevVal) * 100;
      const better = opts.lowerIsBetter ? pct < 0 : pct > 0;
      if (Math.abs(pct) >= 0.5) {
        cls = better ? 'up' : 'down';
        txt = `${pct > 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(1).replace('.', ',')}%`;
      } else txt = '= 0%';
    } else if (nowVal != null && prevVal === 0 && nowVal > 0) {
      cls = opts.lowerIsBetter ? 'down' : 'up'; txt = '▲ novo';
    } else txt = '—';
    const bar = opts.noBar ? '' :
      `<div class="cmp-bar"><i style="width:${Math.min(100, ((nowVal || 0) / GOAL_MIN) * 100).toFixed(1)}%"></i></div>`;
    return `
      <div class="cmp">
        <div class="cmp-title">${title}</div>
        <div class="cmp-row">
          <span class="cmp-now">${nowVal == null ? '—' : fmt(nowVal)}</span>
          <span class="cmp-delta ${cls}">${txt}</span>
        </div>
        <div class="cmp-prev">${prevLabel}: ${prevVal == null ? '—' : fmt(prevVal)}</div>
        ${bar}
      </div>`;
  }

  function renderCompare(byDay) {
    const now = new Date();
    const sow = startOfWeek(now), som = startOfMonth(now);
    const prevSom = startOfMonth(addDays(som, -1));
    const thisW = avgBetween(byDay, sow, addDays(sow, 7)).avg;
    const lastW = avgBetween(byDay, addDays(sow, -7), sow).avg;
    const thisM = avgBetween(byDay, som, startOfMonth(addDays(som, 32))).avg;
    const lastM = avgBetween(byDay, prevSom, som).avg;
    const slowNow = countSlowBetween(byDay, som, startOfMonth(addDays(som, 32)));
    const slowPrev = countSlowBetween(byDay, prevSom, som);

    $('compare').innerHTML =
      cmpBlock('Esta semana vs. anterior', thisW, lastW, 'Semana passada') +
      cmpBlock('Este mês vs. anterior', thisM, lastM, cap(prevSom.toLocaleDateString('pt-PT', { month: 'long' }))) +
      cmpBlock('Noites a demorar a adormecer (mês)', slowNow.n, slowPrev.n, 'Mês passado',
        { fmt: (v) => `${v} ${v === 1 ? 'noite' : 'noites'}`, lowerIsBetter: true, noBar: true });
  }

  /* ============================================================
   *  Desenho: gráficos (Chart.js)
   * ============================================================ */
  function setupChartDefaults() {
    Chart.defaults.color = '#8a92b8';
    Chart.defaults.font.family = 'Inter, system-ui, sans-serif';
    Chart.defaults.font.size = 12;
    Chart.defaults.borderColor = 'rgba(255,255,255,0.05)';
    Chart.defaults.animation.duration = 300;
    Object.assign(Chart.defaults.plugins.tooltip, {
      backgroundColor: 'rgba(15,19,40,0.95)', borderColor: 'rgba(255,255,255,0.1)', borderWidth: 1,
      padding: 12, cornerRadius: 12, titleColor: '#eef0ff', bodyColor: '#c7cbe8', displayColors: true, boxPadding: 4,
    });
  }

  function dayLabels(days) {
    return days.map((d) => state.range <= 7
      ? `${shortWeekday(d)} ${d.getDate()}`
      : d.toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' }));
  }

  function renderCharts(byDay) {
    if (!window.Chart) return; // sem internet para carregar a biblioteca
    const today = startOfDay(new Date());
    const days = Array.from({ length: state.range }, (_, i) => addDays(today, i - state.range + 1));
    const labels = dayLabels(days);
    const hours = days.map((d) => { const e = byDay.get(dayKey(d)); return e ? +(e.total / 60).toFixed(2) : null; });

    // Cor de cada barra: azul elétrico se atingiu a meta, roxo se ≥7h, roxo apagado se menos
    const barColor = (ctx) => {
      const v = ctx.raw, { chart } = ctx, area = chart.chartArea;
      if (!area || v == null) return 'transparent';
      const g = chart.ctx.createLinearGradient(0, area.bottom, 0, area.top);
      if (v * 60 >= GOAL_MIN) { g.addColorStop(0, 'rgba(59,130,246,0.55)'); g.addColorStop(1, '#38bdf8'); }
      else if (v * 60 >= MIN_7H) { g.addColorStop(0, 'rgba(109,74,255,0.5)'); g.addColorStop(1, '#8b5cf6'); }
      else { g.addColorStop(0, 'rgba(139,92,246,0.18)'); g.addColorStop(1, 'rgba(139,92,246,0.5)'); }
      return g;
    };

    const barData = {
      labels,
      datasets: [
        {
          type: 'bar', label: 'Sono', data: hours, backgroundColor: barColor,
          borderRadius: state.range > 30 ? 4 : 8, borderSkipped: false,
          maxBarThickness: 38, categoryPercentage: state.range > 30 ? 0.9 : 0.7,
        },
        {
          type: 'line', label: `Meta ${GOAL_MIN / 60}h`, data: days.map(() => GOAL_MIN / 60),
          borderColor: 'rgba(255,255,255,0.45)', borderWidth: 1.5, borderDash: [6, 6], pointRadius: 0, pointHoverRadius: 0,
        },
      ],
    };
    const yMax = Math.max(10, Math.ceil(Math.max(0, ...hours.filter((h) => h != null)) + 1));

    if (charts.bars) { charts.bars.data = barData; charts.bars.options.scales.y.max = yMax; charts.bars.update(); }
    else {
      charts.bars = new Chart($('chart-bars'), {
        data: barData,
        options: {
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: false },
            tooltip: {
              filter: (i) => i.datasetIndex === 0,
              callbacks: { label: (c) => (c.raw == null ? ' Sem registo' : ` ${fmtDur(c.raw * 60)}`) },
            },
          },
          scales: {
            x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 12 } },
            y: { beginAtZero: true, max: yMax, ticks: { stepSize: 2, callback: (v) => v + 'h' }, grid: { color: 'rgba(255,255,255,0.05)' }, border: { display: false } },
          },
        },
      });
    }

    // ---- Horários: hora de deitar e de acordar ----
    // Convertemos para "horas" contínuas: 23:00 → 23, 01:00 → 25, 07:30 → 31.5
    const toAxis = (iso) => { const d = new Date(iso); let t = d.getHours() + d.getMinutes() / 60; if (t < 18) t += 24; return +t.toFixed(2); };
    const bed = days.map((d) => { const e = byDay.get(dayKey(d)); return e ? toAxis(e.main.bedtime) : null; });
    const wake = days.map((d) => { const e = byDay.get(dayKey(d)); return e ? toAxis(e.main.wake_time) : null; });
    const axisLabel = (v) => fmtClock(v * 60);

    const lineData = {
      labels,
      datasets: [
        {
          label: 'Deitar', data: bed, borderColor: '#8b5cf6', backgroundColor: '#8b5cf6',
          tension: 0.35, spanGaps: true, borderWidth: 2.5, pointRadius: state.range > 30 ? 0 : 3, pointHoverRadius: 5,
        },
        {
          label: 'Acordar', data: wake, borderColor: '#fb923c', backgroundColor: 'rgba(139,92,246,0.07)',
          pointBackgroundColor: '#fb923c', fill: '-1', // sombreado entre as duas linhas = janela de sono
          tension: 0.35, spanGaps: true, borderWidth: 2.5, pointRadius: state.range > 30 ? 0 : 3, pointHoverRadius: 5,
        },
      ],
    };

    if (charts.times) { charts.times.data = lineData; charts.times.update(); }
    else {
      charts.times = new Chart($('chart-times'), {
        type: 'line',
        data: lineData,
        options: {
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: (c) => (c.raw == null ? '' : ` ${c.dataset.label}: ${axisLabel(c.raw)}`) } },
          },
          scales: {
            x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 12 } },
            y: { ticks: { callback: axisLabel, stepSize: 2 }, grid: { color: 'rgba(255,255,255,0.05)' }, border: { display: false } },
          },
        },
      });
    }
  }

  /* ============================================================
   *  Desenho: histórico
   * ============================================================ */
  const ICON_EDIT = '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/></svg>';
  const ICON_DEL = '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';

  function renderHistory(flashId) {
    const rows = state.rows;
    $('hist-count').textContent = `${rows.length} ${rows.length === 1 ? 'registo' : 'registos'}`;
    $('empty').hidden = rows.length > 0;
    $('btn-sample').hidden = !(DB.isDemo && rows.length === 0);

    $('history').innerHTML = rows.map((r) => {
      const bed = new Date(r.bedtime);
      const wake = r.wake_time ? new Date(r.wake_time) : null;
      const m = minutesOf(r);
      let dur;
      if (!wake) dur = `<span class="badge live">● A dormir · ${fmtDur((Date.now() - bed) / 60000)}</span>`;
      else {
        const cls = m >= GOAL_MIN ? 'good' : m >= MIN_7H ? 'ok' : 'low';
        dur = `<span class="badge ${cls}">${fmtDur(m)}</span>`;
      }
      const slow = r.fell_asleep_slowly === true ? '<span class="tag slow">Demorei</span>'
        : r.fell_asleep_slowly === false ? '<span class="tag">Rápido</span>' : '<span class="tag">—</span>';
      return `
        <tr data-id="${escapeHtml(r.id)}" class="${r.id === flashId ? 'flash' : ''}">
          <td class="night">${escapeHtml(cap(fmtNight(r)))}<small>${bed.getFullYear()}</small></td>
          <td>${hm(bed)}</td>
          <td>${wake ? hm(wake) : '—'}</td>
          <td>${dur}</td>
          <td>${slow}</td>
          <td class="right">
            <button class="icon-btn" data-edit title="Editar" aria-label="Editar">${ICON_EDIT}</button>
            <button class="icon-btn del" data-del title="Apagar" aria-label="Apagar">${ICON_DEL}</button>
          </td>
        </tr>`;
    }).join('');
  }

  /* ============================================================
   *  Banner "a dormir agora"
   * ============================================================ */
  function renderNow() {
    const open = state.rows.find((r) => !r.wake_time);
    $('now').hidden = !open;
    if (open) {
      const bed = new Date(open.bedtime);
      $('now-text').textContent = `desde as ${hm(bed)} · há ${fmtDur((Date.now() - bed) / 60000)}`;
    }
  }

  /* ============================================================
   *  Carregar e desenhar tudo
   * ============================================================ */
  function renderAll(flashId) {
    const done = state.rows.filter((r) => r.wake_time);
    const byDay = groupByDay(done);
    renderCards(byDay, done);
    renderCompare(byDay);
    renderCharts(byDay);
    renderHistory(flashId);
    renderNow();
  }

  async function reload(flashId) {
    try {
      state.rows = await DB.list();
      renderAll(flashId);
    } catch (err) {
      console.error(err);
      toast('Erro a carregar os dados: ' + err.message);
    }
  }

  /* ============================================================
   *  Adicionar / editar / apagar
   * ============================================================ */
  const toInput = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${dayKey(d)}T${hm(d)}`; };

  function openEditor(row) {
    state.editingId = row ? row.id : null;
    $('dlg-title').textContent = row ? 'Editar noite' : 'Adicionar noite';
    $('f-error').textContent = '';
    if (row) {
      $('f-bed').value = toInput(row.bedtime);
      $('f-wake').value = toInput(row.wake_time);
      $('f-slow').value = row.fell_asleep_slowly == null ? '' : String(row.fell_asleep_slowly);
    } else {
      // Sugestão: ontem às 23:30 → hoje às 07:30
      const y = addDays(startOfDay(new Date()), -1);
      $('f-bed').value = `${dayKey(y)}T23:30`;
      $('f-wake').value = `${dayKey(new Date())}T07:30`;
      $('f-slow').value = '';
    }
    $('dlg-edit').showModal();
  }

  async function submitEditor(e) {
    e.preventDefault();
    const bedV = $('f-bed').value, wakeV = $('f-wake').value;
    const err = (msg) => { $('f-error').textContent = msg; };
    if (!bedV) return err('Indica a hora a que foste dormir.');
    const bed = new Date(bedV), wake = wakeV ? new Date(wakeV) : null;
    if (bed > new Date()) return err('A hora de deitar não pode ser no futuro.');
    if (wake && wake <= bed) return err('A hora de acordar tem de ser depois da hora de deitar.');
    if (wake && wake - bed > 24 * 3600e3) return err('Mais de 24h de sono? Confirma as datas.');
    if (!wake && state.rows.some((r) => !r.wake_time && r.id !== state.editingId)) {
      return err('Já existe uma noite em curso. Indica a hora de acordar.');
    }
    const slowV = $('f-slow').value;
    const row = {
      id: state.editingId || DB.uuid(),
      bedtime: bed.toISOString(),
      wake_time: wake ? wake.toISOString() : null,
      fell_asleep_slowly: slowV === '' ? null : slowV === 'true',
    };
    try {
      state.lastLocal = Date.now();
      await DB.save(row);
      $('dlg-edit').close();
      toast(state.editingId ? 'Registo atualizado ✓' : 'Noite adicionada ✓');
      await reload(row.id);
    } catch (ex) {
      err('Não foi possível guardar: ' + ex.message);
    }
  }

  function askDelete(row) {
    state.deletingId = row.id;
    $('del-text').textContent = `${cap(fmtNight(row))} · ${hm(new Date(row.bedtime))} → ${row.wake_time ? hm(new Date(row.wake_time)) : 'em curso'}. Esta ação não pode ser desfeita.`;
    $('dlg-delete').showModal();
  }

  async function confirmDelete(e) {
    e.preventDefault();
    try {
      state.lastLocal = Date.now();
      await DB.remove(state.deletingId);
      $('dlg-delete').close();
      toast('Registo apagado');
      await reload();
    } catch (ex) {
      toast('Erro ao apagar: ' + ex.message);
    }
  }

  /* ============================================================
   *  Exportar CSV (separador ";" para abrir bem no Excel PT)
   * ============================================================ */
  function exportCsv() {
    const head = ['id', 'noite', 'hora_deitar', 'hora_acordar', 'duracao_minutos', 'duracao', 'demorei_a_adormecer', 'bedtime_iso', 'wake_time_iso', 'created_at'];
    const lines = [head.join(';')];
    for (const r of [...state.rows].reverse()) {
      const bed = new Date(r.bedtime), wake = r.wake_time ? new Date(r.wake_time) : null;
      const m = minutesOf(r);
      lines.push([
        r.id, cap(fmtNight(r)), `${bed.toLocaleDateString('pt-PT')} ${hm(bed)}`,
        wake ? `${wake.toLocaleDateString('pt-PT')} ${hm(wake)}` : '',
        m ?? '', m != null ? fmtDur(m) : '',
        r.fell_asleep_slowly == null ? '' : r.fell_asleep_slowly ? 'Sim' : 'Não',
        r.bedtime, r.wake_time || '', r.created_at || '',
      ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';'));
    }
    // ﻿ (BOM) para o Excel reconhecer os acentos
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sono-${dayKey(new Date())}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(`CSV exportado (${state.rows.length} registos)`);
  }

  /* ============================================================
   *  Dados de exemplo (só em modo demonstração)
   * ============================================================ */
  async function fillSample() {
    const today = startOfDay(new Date());
    for (let i = 75; i >= 1; i--) {
      if (Math.random() < 0.06) continue; // algumas noites esquecidas
      const night = addDays(today, -i);
      const bed = new Date(night); bed.setHours(22, 30 + Math.round((Math.random() - 0.35) * 120), 0, 0);
      const durMin = Math.round(330 + Math.random() * 190);
      const wake = new Date(bed.getTime() + durMin * 60000);
      await DB.save({
        id: DB.uuid(), bedtime: bed.toISOString(), wake_time: wake.toISOString(),
        fell_asleep_slowly: Math.random() < 0.15 ? null : Math.random() < 0.28,
      });
    }
    await reload();
    toast('Dados de exemplo criados');
  }

  /* ============================================================
   *  Tempo real
   * ============================================================ */
  let rtTimer;
  function onRealtime(payload) {
    clearTimeout(rtTimer);
    rtTimer = setTimeout(async () => {
      const fromElsewhere = Date.now() - state.lastLocal > 2000;
      const id = (payload && (payload.new && payload.new.id)) || null;
      await reload(fromElsewhere ? id : null);
      if (fromElsewhere) {
        const ev = payload && payload.eventType;
        const r = payload && payload.new;
        if (ev === 'INSERT' && r && !r.wake_time) toast('🌙 Boa noite — registo recebido do telemóvel');
        else if (ev === 'UPDATE' && r && r.wake_time && minutesOf(r) != null) toast(`☀️ Bom dia — dormiste ${fmtDur(minutesOf(r))}`);
        else toast('Dados atualizados');
      }
    }, 250);
  }

  function setLive(status) {
    const el = $('live');
    el.className = 'live ' + ({ live: 'on', demo: 'demo', off: 'off' }[status] || '');
    el.querySelector('span').textContent =
      { live: 'Ao vivo', demo: 'Modo demonstração', off: 'Sem tempo real', connecting: 'A ligar…' }[status] || status;
  }

  /* ============================================================
   *  Toast
   * ============================================================ */
  let toastT;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => el.classList.remove('show'), 2800);
  }

  /* ============================================================
   *  Arranque
   * ============================================================ */
  function init() {
    $('today').textContent = cap(new Date().toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
    $('foot').textContent = DB.isDemo
      ? 'Modo demonstração: os dados estão guardados só neste browser. Configura o Supabase em shared/config.js.'
      : 'Ligado ao Supabase · os dados atualizam sozinhos quando usas o telemóvel.';
    if (window.Chart) setupChartDefaults();

    // Seletor 7 / 30 / 90 dias
    $('range').addEventListener('click', (e) => {
      const b = e.target.closest('[data-range]');
      if (!b) return;
      state.range = +b.dataset.range;
      $('range').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
      $('bar-caption').textContent = `Por dia · últimos ${state.range} dias · meta de ${GOAL_MIN / 60}h`;
      renderCharts(groupByDay(state.rows.filter((r) => r.wake_time)));
    });

    // Ações da tabela
    $('history').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      const row = state.rows.find((r) => r.id === tr.dataset.id);
      if (!row) return;
      if (e.target.closest('[data-edit]')) openEditor(row);
      else if (e.target.closest('[data-del]')) askDelete(row);
    });

    $('btn-add').addEventListener('click', () => openEditor(null));
    $('btn-export').addEventListener('click', exportCsv);
    $('btn-sample').addEventListener('click', fillSample);
    $('form-edit').addEventListener('submit', submitEditor);
    $('dlg-delete').querySelector('form').addEventListener('submit', confirmDelete);
    document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

    DB.subscribe(onRealtime, setLive);
    reload();

    // Atualiza o contador "a dormir há…" e recarrega ao voltar à janela
    setInterval(() => { renderNow(); if (state.rows.some((r) => !r.wake_time)) renderHistory(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reload(); });
  }

  init();

  // Service worker → permite instalar o dashboard como app no computador
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
