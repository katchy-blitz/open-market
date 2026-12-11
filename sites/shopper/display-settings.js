// Small settings dialog for how prices are shown and how order requests are sent.
// The AI key lives in the official assistant's own settings panel, not here.
import { loadPrefs, savePrefs, CURRENCIES, CHANNELS } from './prefs.js';

export function openDisplaySettings({ onChange, showChannel = true } = {}) {
  const prefs = loadPrefs();
  const dlg = document.createElement('dialog');
  dlg.className = 'settings';
  dlg.setAttribute('aria-labelledby', 'set-title');
  dlg.innerHTML = `<form method="dialog">
    <h2 id="set-title">Display settings</h2>
    <fieldset><legend>Money</legend>
      <label>Show prices in <select id="s-cur">${CURRENCIES.map((c) => `<option>${c}</option>`).join('')}</select></label>
      <label id="rate-row">Exchange rate: 1 USD = <input id="s-rate" type="number" min="0" step="any"></label>
      <p class="hint" id="rate-hint">Sellers price in their own currency, mostly US dollars. Type the rate yourself; it is not looked up. Until you set one, prices show in dollars.</p>
    </fieldset>
    ${showChannel ? `<fieldset><legend>Order requests</legend>
      <label>Send requests by <select id="s-chan">${Object.entries(CHANNELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <p class="hint">Nothing is sent from here. The app prepares the message and you send it.</p>
    </fieldset>` : ''}
    <div class="row"><button value="save" id="s-save">Save</button><button value="cancel" class="quiet">Close</button></div>
  </form>`;
  document.body.appendChild(dlg);
  const $ = (id) => dlg.querySelector(id);
  $('#s-cur').value = prefs.currency; $('#s-rate').value = prefs.rate;
  if (showChannel) $('#s-chan').value = prefs.channel;
  const sync = () => { const usd = $('#s-cur').value === 'USD'; $('#rate-row').hidden = usd; $('#rate-hint').hidden = usd; };
  $('#s-cur').addEventListener('change', () => { if ($('#s-cur').value !== 'USD' && Number($('#s-rate').value) === 1) $('#s-rate').value = ''; sync(); });
  sync();
  dlg.addEventListener('close', () => {
    let saved = false;
    if (dlg.returnValue === 'save') {
      const c = $('#s-cur').value; const rate = c === 'USD' ? 1 : Number($('#s-rate').value);
      savePrefs({ currency: rate > 0 ? c : 'USD', rate: rate > 0 ? rate : 1, channel: showChannel ? $('#s-chan').value : prefs.channel });
      saved = true;
    }
    dlg.remove();
    if (saved && onChange) onChange();
  });
  dlg.showModal();
}
