// Small settings dialog for how prices are shown and how order requests are sent.
// The AI key lives in the official assistant's own settings panel, not here.
import { loadPrefs, savePrefs, ensureRates, loadRates, CURRENCIES, CHANNELS } from './prefs.js';

export function openDisplaySettings({ onChange, showChannel = true } = {}) {
  const prefs = loadPrefs();
  const dlg = document.createElement('dialog');
  dlg.className = 'settings';
  dlg.setAttribute('aria-labelledby', 'set-title');
  dlg.innerHTML = `<form method="dialog">
    <h2 id="set-title">Display settings</h2>
    <fieldset><legend>Money</legend>
      <label>Show prices in <select id="s-cur">${CURRENCIES.map((c) => `<option>${c}</option>`).join('')}</select></label>
      <p class="hint" id="rate-hint" role="status">Exchange rates are looked up for you and refreshed daily.</p>
    </fieldset>
    ${showChannel ? `<fieldset><legend>Order requests</legend>
      <label>Send requests by <select id="s-chan">${Object.entries(CHANNELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <p class="hint">Nothing is sent from here. The app prepares the message and you send it.</p>
    </fieldset>` : ''}
    <fieldset><legend>Appearance</legend>
      <label>Theme <select id="s-theme">${Object.entries((globalThis.OpenMarketTheme && globalThis.OpenMarketTheme.MODES) || { light: 'Light' }).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    </fieldset>
    <div class="row"><button value="save" id="s-save">Save</button><button value="cancel" class="quiet">Close</button></div>
  </form>`;
  document.body.appendChild(dlg);
  const $ = (id) => dlg.querySelector(id);
  $('#s-cur').value = prefs.currency;
  if (showChannel) $('#s-chan').value = prefs.channel;
  if (globalThis.OpenMarketTheme) $('#s-theme').value = globalThis.OpenMarketTheme.get();
  const rateNote = (r) => { $('#rate-hint').textContent = r ? 'Exchange rates from ' + r.source + ', updated ' + (r.updated ? r.updated.slice(0, 16) : 'today') + '.' : 'Could not get today\'s exchange rates, so prices stay in the seller\'s currency for now.'; };
  ensureRates().then(rateNote);
  dlg.addEventListener('close', () => {
    let saved = false;
    if (dlg.returnValue === 'save') {
      savePrefs({ currency: $('#s-cur').value, channel: showChannel ? $('#s-chan').value : prefs.channel });
      if (globalThis.OpenMarketTheme) globalThis.OpenMarketTheme.set($('#s-theme').value);
      saved = true;
    }
    dlg.remove();
    if (saved && onChange) onChange();
  });
  dlg.showModal();
}
