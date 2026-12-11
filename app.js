'use strict';

const FILE = 'data.json';
const AI_URL = 'https://router.requesty.ai/v1/chat/completions';
const AI_MODEL = 'google/gemma-4-31b-it';
const $ = (id) => document.getElementById(id);
let records = [];

// ---------- настройки (хранятся только в этом браузере) ----------
function loadSettings() {
  try { return JSON.parse(localStorage.getItem('settings')) || {}; }
  catch { return {}; }
}
let settings = loadSettings();

function setStatus(text, isError = false) {
  $('status').textContent = text;
  $('status').className = isError ? 'error' : '';
}

// ---------- GitHub как база данных ----------
function github(path, options = {}) {
  return fetch(`https://api.github.com/repos/${settings.repo}${path}`, {
    ...options,
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${settings.token}`,
      Accept: 'application/vnd.github+json',
      ...options.headers,
    },
  });
}

const decode = (b64) =>
  new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, '')), (c) => c.charCodeAt(0)));
const encode = (text) =>
  btoa(Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join(''));

async function readData() {
  const res = await github(`/contents/${FILE}`);
  if (res.status === 404) {
    // Нет файла или нет доступа к репозиторию? Проверяем.
    const repo = await github('');
    if (!repo.ok) throw new Error('Репозиторий не найден: проверь название и доступ токена');
    return { list: [], sha: undefined };
  }
  if (!res.ok) throw new Error(`GitHub ответил ${res.status}: проверь токен и настройки`);
  const file = await res.json();
  let text;
  if (file.encoding === 'base64') {
    text = decode(file.content);
  } else {
    // файлы больше 1 МБ GitHub отдаёт только в «сыром» виде
    const raw = await github(`/contents/${FILE}`, { headers: { Accept: 'application/vnd.github.raw+json' } });
    if (!raw.ok) throw new Error(`GitHub ответил ${raw.status}`);
    text = await raw.text();
  }
  return { list: JSON.parse(text), sha: file.sha };
}

// Читаем свежую версию, меняем, записываем. При конфликте пробуем ещё раз.
async function changeData(change, message) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { list, sha } = await readData();
    const next = change(list).sort((a, b) => new Date(a.time) - new Date(b.time));
    const res = await github(`/contents/${FILE}`, {
      method: 'PUT',
      body: JSON.stringify({ message, sha, content: encode(JSON.stringify(next, null, 1)) }),
    });
    if (res.ok) { records = next; render(); return; }
    if (res.status !== 409 && res.status !== 422) {
      throw new Error(`Не удалось сохранить (${res.status}): у токена должно быть право Contents: Read and write`);
    }
  }
  throw new Error('Не удалось сохранить из-за конфликта версий, попробуй ещё раз');
}

// ---------- время ----------
const pad = (n) => String(n).padStart(2, '0');

// Местное время вместе со смещением: 2026-12-05T19:02:00+04:00
function localIso(d) {
  const off = -d.getTimezoneOffset();
  const abs = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${off >= 0 ? '+' : '-'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

const pretty = (iso) =>
  new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });

// ---------- статистика ----------
function lastDays(days) {
  if (!days) return records;
  const from = Date.now() - days * 86400000;
  return records.filter((r) => new Date(r.time) >= from);
}

function summary(list) {
  const line = (key, name) => {
    const v = list.map((r) => r[key]).filter((x) => x != null);
    if (!v.length) return null;
    const avg = Math.round(v.reduce((a, b) => a + b, 0) / v.length);
    return `${name}: среднее ${avg}, мин ${Math.min(...v)}, макс ${Math.max(...v)}`;
  };
  if (!list.length) return ['Нет записей за этот период'];
  return [`Записей: ${list.length}`, line('sys', 'Верхнее'), line('dia', 'Нижнее'), line('pulse', 'Пульс')].filter(Boolean);
}

function svgEl(name, attrs, text) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
}

function drawChart(list) {
  $('chart').replaceChildren();
  if (list.length < 2) return;
  const W = 340, H = 220, L = 32, R = 8, T = 20, B = 20;
  const times = list.map((r) => new Date(r.time).getTime());
  const t0 = times[0], t1 = times[times.length - 1];
  const min = Math.min(...list.map((r) => r.dia)) - 10;
  const max = Math.max(...list.map((r) => r.sys)) + 10;
  const x = (t) => L + (W - L - R) * (t1 === t0 ? 0.5 : (t - t0) / (t1 - t0));
  const y = (v) => T + (H - T - B) * (1 - (v - min) / (max - min));
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'График давления' });

  for (const v of [min, Math.round((min + max) / 2), max]) {
    svg.append(svgEl('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: '#8885' }));
    svg.append(svgEl('text', { x: 0, y: y(v) + 4 }, v));
  }
  for (const [key, color] of [['sys', '#d9480f'], ['dia', '#1c7ed6']]) {
    const points = list.map((r, i) => `${x(times[i])},${y(r[key])}`).join(' ');
    svg.append(svgEl('polyline', { points, fill: 'none', stroke: color, 'stroke-width': 2 }));
    list.forEach((r, i) => svg.append(svgEl('circle', { cx: x(times[i]), cy: y(r[key]), r: 3, fill: color })));
  }
  svg.append(svgEl('text', { x: L, y: H - 4 }, pretty(list[0].time)));
  svg.append(svgEl('text', { x: W - R, y: H - 4, 'text-anchor': 'end' }, pretty(list[list.length - 1].time)));
  svg.append(svgEl('text', { x: L, y: 12 }, 'оранжевый: верхнее, синий: нижнее'));
  $('chart').append(svg);
}

// ---------- отрисовка ----------
function render() {
  const list = lastDays(Number($('period').value));
  $('stats').replaceChildren(...summary(list).map((text) => {
    const div = document.createElement('div');
    div.textContent = text;
    return div;
  }));
  drawChart(list);

  $('history').replaceChildren(...[...records].reverse().map((r) => {
    const tr = document.createElement('tr');
    for (const text of [pretty(r.time), `${r.sys}/${r.dia}`, r.pulse ?? '—']) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    }
    const del = document.createElement('button');
    del.textContent = '×';
    del.title = 'Удалить';
    del.onclick = async () => {
      if (!confirm(`Удалить запись ${r.sys}/${r.dia} от ${pretty(r.time)}?`)) return;
      del.disabled = true;
      try {
        await changeData((all) => all.filter((x) => x.id !== r.id), 'Удалена запись');
        setStatus('Запись удалена');
      } catch (e) {
        del.disabled = false;
        setStatus(e.message, true);
      }
    };
    const td = document.createElement('td');
    td.append(del);
    tr.append(td);
    return tr;
  }));
}

// ---------- новая запись ----------
$('add-form').onsubmit = async (event) => {
  event.preventDefault();
  if (!settings.token) { $('settings').open = true; return setStatus('Сначала заполни настройки', true); }
  const sys = Number($('sys').value);
  const dia = Number($('dia').value);
  if (sys <= dia) return setStatus('Верхнее должно быть больше нижнего, проверь цифры', true);
  const record = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    time: localIso($('time').value ? new Date($('time').value) : new Date()),
    sys,
    dia,
    pulse: $('pulse').value ? Number($('pulse').value) : null,
  };
  $('save').disabled = true;
  setStatus('Сохраняю…');
  try {
    await changeData((all) => [...all.filter((x) => x.id !== record.id), record], 'Новая запись');
    $('add-form').reset();
    setStatus(`Сохранено: ${sys}/${dia}`);
  } catch (e) {
    setStatus(e.message, true);
  } finally {
    $('save').disabled = false;
  }
};

// ---------- вопрос к ИИ ----------
$('ask-form').onsubmit = async (event) => {
  event.preventDefault();
  if (!settings.aikey) { $('settings').open = true; return setStatus('Добавь ключ Requesty в настройках', true); }
  const sent = records.slice(-500);
  const table = sent.map((r) => `${r.time};${r.sys};${r.dia};${r.pulse ?? ''}`).join('\n');
  const stats = [7, 30, 0]
    .map((d) => `${d ? `За ${d} дней` : 'За всё время'}: ${summary(lastDays(d)).join('. ')}`)
    .join('\n');
  const system =
    'Ты помогаешь смотреть дневник давления. Отвечай по-русски, коротко и только по данным ниже. ' +
    'Если записей за нужную дату нет, так и скажи. Диагнозы не ставь и лечение не назначай.\n' +
    `Сейчас: ${localIso(new Date())}\n` +
    `Готовая статистика (посчитана точно):\n${stats}\n` +
    `Записей всего: ${records.length}, ниже последние ${sent.length}.\n` +
    `время;верхнее;нижнее;пульс\n${table}`;

  $('ask').disabled = true;
  $('answer').textContent = 'Думаю…';
  try {
    const res = await fetch(AI_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${settings.aikey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: AI_MODEL,
        messages: [{ role: 'system', content: system }, { role: 'user', content: $('question').value }],
      }),
    });
    const data = await res.json().catch(() => ({}));
    const text = data.choices?.[0]?.message?.content;
    if (!res.ok || !text) {
      throw new Error(data.error?.message || `пустой ответ (${res.status})`);
    }
    $('answer').textContent = `${text}\n\n(модель: ${data.model})`;
  } catch (e) {
    $('answer').textContent = `ИИ не ответил: ${e.message}. Попробуй ещё раз.`;
  } finally {
    $('ask').disabled = false;
  }
};

// ---------- запуск ----------
async function refresh() {
  if (!settings.repo || !settings.token) {
    $('settings').open = true;
    render();
    return setStatus('Заполни настройки внизу страницы');
  }
  setStatus('Загружаю…');
  try {
    records = (await readData()).list;
    render();
    setStatus('');
  } catch (e) {
    setStatus(e.message, true);
  }
}

$('settings-form').onsubmit = (event) => {
  event.preventDefault();
  settings = { repo: $('repo').value.trim(), token: $('token').value.trim(), aikey: $('aikey').value.trim() };
  try { localStorage.setItem('settings', JSON.stringify(settings)); }
  catch { alert('Браузер не даёт сохранить настройки: после закрытия страницы их придётся ввести снова'); }
  $('settings').open = false;
  refresh();
};

$('forget').onclick = () => {
  try { localStorage.removeItem('settings'); } catch { /* хранилище недоступно */ }
  location.reload();
};

$('period').onchange = render;
for (const key of ['repo', 'token', 'aikey']) $(key).value = settings[key] || '';
refresh();
