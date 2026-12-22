// ============================================================================
// TradeFlow App Bridge Content Script
// Shares active TradeFlow Supabase session with extension & notifies app on sync
// ============================================================================

(function () {
  function readSupabaseSessionFromLocalStorage() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key === 'sb-stmmeddkycvhelvxgone-auth-token') {
          const raw = localStorage.getItem(key);
          if (!raw) continue;
          const parsed = JSON.parse(raw);
          const sessionObj = parsed?.currentSession || parsed;
          if (sessionObj?.access_token && sessionObj?.user?.id) {
            return {
              access_token: sessionObj.access_token,
              refresh_token: sessionObj.refresh_token,
              expires_at: sessionObj.expires_at,
              user: sessionObj.user,
            };
          }
        }
      }
    } catch (error) { console.warn('Cannot read TradeFlow session', error); }
    return null;
  }

  function pushSessionToExtension() {
    const session = readSupabaseSessionFromLocalStorage();
    if (session) {
      chrome.runtime.sendMessage({ type: 'SAVE_SESSION_FROM_APP', session }).catch(error => console.warn('Session bridge unavailable', error));
    }
    return session;
  }

  // Deliver a local snapshot only to the matching signed-in TradeFlow user.
  async function publishPendingFunding() {
    const id = readSupabaseSessionFromLocalStorage()?.user.id;
    if (!id) return;
    const key = 'funding:' + id;
    const data = await chrome.storage.local.get(key);
    if (readSupabaseSessionFromLocalStorage()?.user.id !== id) return;
    const localKey = 'tradeflow:' + key;
    const next = data[key] ? JSON.stringify(data[key]) : null;
    if (localStorage.getItem(localKey) === next) return;
    if (next) localStorage.setItem(localKey, next);
    else localStorage.removeItem(localKey);
    window.dispatchEvent(new CustomEvent('tradeflow:broker-synced', { detail: { insertedCount: 0 } }));
  }

  function refreshFunding() {
    publishPendingFunding().catch(error => console.warn('Local funding sync failed', error));
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && Object.keys(changes).some(key => key.startsWith('funding:'))) refreshFunding();
  });
  refreshFunding();

  // Push session immediately on load if TradeFlow is logged in
  pushSessionToExtension();

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'GRAB_SESSION_NOW') {
      const s = pushSessionToExtension();
      refreshFunding();
      sendResponse({ ok: Boolean(s), session: s });
      return true;
    }

    if (msg.type === 'TRADEFLOW_SYNC_COMPLETED') {
      if (msg.balanceSynced) {
        try {
          localStorage.setItem('tradeflow_broker_balance_synced', '1');
        } catch (error) { console.warn('[TradeFlow] Could not persist balance sync status', error); }
      }
      window.dispatchEvent(
        new CustomEvent('tradeflow:broker-synced', {
          detail: { insertedCount: msg.insertedCount || 0, balanceSynced: Boolean(msg.balanceSynced) },
        })
      );
      sendResponse({ ok: true });
      return true;
    }
  });
})();
