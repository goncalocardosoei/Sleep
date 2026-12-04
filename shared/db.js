/* ============================================================
 *  db.js — camada de dados partilhada pelas duas apps
 *
 *  Fala com o Supabase através da API REST (simples "fetch"),
 *  por isso a app do telemóvel não precisa de bibliotecas extra.
 *  O dashboard do PC usa também a biblioteca supabase-js para
 *  receber alterações em tempo real (Realtime).
 *
 *  Se o config.js não tiver chaves, entra em MODO DEMONSTRAÇÃO:
 *  os dados ficam no localStorage e as abas do mesmo browser
 *  falam entre si através de um BroadcastChannel.
 * ============================================================ */
(function () {
  'use strict';

  const cfg = window.SONO_CONFIG || {};
  const BASE_URL = (cfg.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const KEY = (cfg.SUPABASE_KEY || '').trim();
  const DEMO = !BASE_URL || !KEY;
  const TABLE = 'sleep_sessions';
  const DEMO_STORAGE = 'sono.demo.db';
  // Colunas que a app pode escrever (duration_minutes é calculada pela BD)
  const WRITABLE = ['id', 'bedtime', 'wake_time', 'fell_asleep_slowly'];

  /* ---------- utilitários ---------- */

  /** Gera um UUID v4 (funciona mesmo fora de HTTPS, ex.: IP da rede local). */
  function uuid() {
    if (window.crypto && crypto.randomUUID && window.isSecureContext) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  /** Duração em minutos (igual ao cálculo feito no Supabase). */
  function durationOf(row) {
    if (!row || !row.wake_time) return null;
    return Math.round((new Date(row.wake_time) - new Date(row.bedtime)) / 60000);
  }

  /** Fica só com as colunas que podemos enviar. */
  function clean(obj) {
    const out = {};
    for (const k of WRITABLE) if (k in obj) out[k] = obj[k];
    return out;
  }

  /** Erro "de rede" = vale a pena tentar outra vez mais tarde. */
  function isNetworkError(err) {
    return !err.status || err.status >= 500 || err.status === 408 || err.status === 429;
  }

  /* ---------- modo demonstração (localStorage) ---------- */

  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('sono-demo') : null;
  const listeners = new Set();

  function demoRead() {
    try { return JSON.parse(localStorage.getItem(DEMO_STORAGE)) || []; } catch { return []; }
  }
  function demoWrite(rows, change) {
    localStorage.setItem(DEMO_STORAGE, JSON.stringify(rows));
    listeners.forEach((fn) => fn(change));           // esta aba
    if (channel) channel.postMessage(change);         // outras abas
  }
  if (channel) channel.onmessage = (e) => listeners.forEach((fn) => fn(e.data));

  /* ---------- Supabase REST ---------- */

  async function rest(method, query, body, prefer) {
    const headers = { apikey: KEY, 'Content-Type': 'application/json' };
    // As chaves antigas (JWT "eyJ...") também vão no cabeçalho Authorization
    if (KEY.startsWith('eyJ')) headers.Authorization = 'Bearer ' + KEY;
    if (prefer) headers.Prefer = prefer;
    const res = await fetch(`${BASE_URL}/rest/v1/${TABLE}${query}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    if (!res.ok) {
      let msg = res.statusText;
      try { msg = (await res.json()).message || msg; } catch {}
      const err = new Error(`Supabase ${res.status}: ${msg}`);
      err.status = res.status;
      throw err;
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  function checkOnline() {
    if (DB.forceOffline) { const e = new TypeError('Sem ligação (simulado)'); throw e; }
  }

  /* ---------- API pública ---------- */

  const DB = {
    isDemo: DEMO,
    forceOffline: false, // para testes: simula falta de internet
    uuid,
    durationOf,
    isNetworkError,

    /** Todas as sessões, da mais recente para a mais antiga. */
    async list() {
      checkOnline();
      if (DEMO) return demoRead().sort((a, b) => new Date(b.bedtime) - new Date(a.bedtime));
      return rest('GET', '?select=*&order=bedtime.desc');
    },

    /** Sessão em curso (a dormir), ou null. */
    async getOpen() {
      checkOnline();
      if (DEMO) return (await DB.list()).find((r) => !r.wake_time) || null;
      const rows = await rest('GET', '?select=*&wake_time=is.null&order=bedtime.desc&limit=1');
      return rows[0] || null;
    },

    /** Última noite terminada, ou null. */
    async getLastCompleted() {
      checkOnline();
      if (DEMO) {
        return demoRead().filter((r) => r.wake_time)
          .sort((a, b) => new Date(b.wake_time) - new Date(a.wake_time))[0] || null;
      }
      const rows = await rest('GET', '?select=*&wake_time=not.is.null&order=wake_time.desc&limit=1');
      return rows[0] || null;
    },

    /** Cria ou atualiza (upsert) uma sessão pelo id. */
    async save(row) {
      checkOnline();
      const data = clean(row);
      if (!data.id) data.id = uuid();
      if (DEMO) {
        const rows = demoRead();
        const i = rows.findIndex((r) => r.id === data.id);
        const merged = { ...(i >= 0 ? rows[i] : { created_at: new Date().toISOString(), fell_asleep_slowly: null, wake_time: null }), ...data };
        merged.duration_minutes = durationOf(merged);
        if (i >= 0) rows[i] = merged; else rows.push(merged);
        demoWrite(rows, { eventType: i >= 0 ? 'UPDATE' : 'INSERT', new: merged });
        return merged;
      }
      const out = await rest('POST', '?on_conflict=id', data, 'resolution=merge-duplicates,return=representation');
      return out && out[0];
    },

    /** Altera campos de uma sessão existente. */
    async update(id, patch) {
      checkOnline();
      const data = clean(patch);
      delete data.id;
      if (DEMO) {
        const rows = demoRead();
        const i = rows.findIndex((r) => r.id === id);
        if (i < 0) return null;
        rows[i] = { ...rows[i], ...data };
        rows[i].duration_minutes = durationOf(rows[i]);
        demoWrite(rows, { eventType: 'UPDATE', new: rows[i] });
        return rows[i];
      }
      const out = await rest('PATCH', `?id=eq.${encodeURIComponent(id)}`, data, 'return=representation');
      return out && out[0];
    },

    /** Apaga uma sessão. */
    async remove(id) {
      checkOnline();
      if (DEMO) {
        demoWrite(demoRead().filter((r) => r.id !== id), { eventType: 'DELETE', old: { id } });
        return;
      }
      await rest('DELETE', `?id=eq.${encodeURIComponent(id)}`);
    },

    /**
     * Ouve alterações em tempo real.
     * onChange(payload) é chamado a cada INSERT/UPDATE/DELETE.
     * onStatus('live' | 'connecting' | 'off' | 'demo') informa o estado da ligação.
     */
    subscribe(onChange, onStatus = () => {}) {
      if (DEMO) {
        listeners.add(onChange);
        onStatus('demo');
        return () => listeners.delete(onChange);
      }
      if (!window.supabase || !window.supabase.createClient) { onStatus('off'); return () => {}; }
      const client = window.supabase.createClient(BASE_URL, KEY);
      onStatus('connecting');
      const ch = client
        .channel('sleep-sessions-changes')
        .on('postgres_changes', { event: '*', schema: 'public', table: TABLE }, onChange)
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') onStatus('live');
          else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') onStatus('off');
        });
      return () => client.removeChannel(ch);
    },
  };

  window.DB = DB;
})();
