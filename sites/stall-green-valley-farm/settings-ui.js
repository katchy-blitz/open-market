// Settings dialog: currency, how order requests are sent, and your own AI key.
// The AI key stays in this browser and is only sent to the address you choose.
import { loadLlmConfig, saveLlmConfig, clearLlmConfig } from './runtime/agentic-runtime.js';
import { loadPrefs, savePrefs, CURRENCIES, CHANNELS } from './prefs.js';

const PRESETS = {
  openrouter: { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  groq: { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  ollama: { label: 'Ollama on this computer', baseUrl: 'http://127.0.0.1:11434/v1', model: 'llama3.1' },
  custom: { label: 'Other (OpenAI-compatible)', baseUrl: '', model: '' },
};

export function openSettings({ onChange, showMarket = true } = {}) {
  const prefs = loadPrefs();
  const cur = loadLlmConfig() || { preset: 'groq', ...PRESETS.groq, apiKey: '' };
  const dlg = document.createElement('dialog');
  dlg.className = 'settings';
  dlg.setAttribute('aria-labelledby', 'set-title');
  dlg.innerHTML = `<form method="dialog">
    <h2 id="set-title">Settings</h2>
    ${showMarket ? `<fieldset><legend>Money</legend>
      <label>Show prices in <select id="s-cur">${CURRENCIES.map((c) => `<option>${c}</option>`).join('')}</select></label>
      <label id="rate-row">Exchange rate: 1 USD = <input id="s-rate" type="number" min="0" step="any"></label>
      <p class="hint" id="rate-hint">Sample sellers price in US dollars. Type the rate yourself; it is not looked up. Until you set one, prices show in dollars.</p>
    </fieldset>
    <fieldset><legend>Order requests</legend>
      <label>Send requests by <select id="s-chan">${Object.entries(CHANNELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <p class="hint">Nothing is sent from here. The app prepares the message and you send it.</p>
    </fieldset>` : ''}
    <fieldset><legend>AI</legend>
      <p class="hint">Optional. Add your own key to chat freely. Your key stays in this browser and is only sent to the address below. Nobody else sees it, including the sellers.</p>
      <label>Provider <select id="s-preset">${Object.entries(PRESETS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label>
      <label>Address <input id="s-base" type="url" autocomplete="off"></label>
      <label>Model <input id="s-model" type="text" autocomplete="off"></label>
      <label>Key <input id="s-key" type="password" autocomplete="off" placeholder="Paste your key"></label>
    </fieldset>
    <div class="row"><button value="save" id="s-save">Save</button><button value="clear" id="s-clear" class="quiet">Remove key</button><button value="cancel" class="quiet">Close</button></div>
  </form>`;
  document.body.appendChild(dlg);
  const $ = (id) => dlg.querySelector(id);
  if (showMarket) {
    $('#s-cur').value = prefs.currency; $('#s-chan').value = prefs.channel; $('#s-rate').value = prefs.rate;
    const sync = () => { const usd = $('#s-cur').value === 'USD'; $('#rate-row').hidden = usd; $('#rate-hint').hidden = usd; };
    $('#s-cur').addEventListener('change', () => { if ($('#s-cur').value !== 'USD' && Number($('#s-rate').value) === 1) $('#s-rate').value = ''; sync(); });
    sync();
  }
  $('#s-preset').value = cur.preset || 'custom';
  $('#s-base').value = cur.baseUrl || '';
  $('#s-model').value = cur.model || '';
  $('#s-key').value = cur.apiKey || '';
  $('#s-preset').addEventListener('change', () => { const p = PRESETS[$('#s-preset').value]; $('#s-base').value = p.baseUrl; $('#s-model').value = p.model; });
  dlg.addEventListener('close', () => {
    let changed = null;
    if (dlg.returnValue === 'save') {
      if (showMarket) {
        const c = $('#s-cur').value;
        const rate = c === 'USD' ? 1 : Number($('#s-rate').value);
        savePrefs({ currency: rate > 0 ? c : 'USD', rate: rate > 0 ? rate : 1, channel: $('#s-chan').value });
      }
      const cfg = { preset: $('#s-preset').value, baseUrl: $('#s-base').value.trim(), model: $('#s-model').value.trim(), apiKey: $('#s-key').value.trim() };
      if (cfg.baseUrl && cfg.model && cfg.apiKey) saveLlmConfig(cfg);
      changed = { saved: true };
    } else if (dlg.returnValue === 'clear') { clearLlmConfig(); changed = { cleared: true }; }
    dlg.remove();
    if (changed && onChange) onChange(changed);
  });
  dlg.showModal();
}
