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

let statusTimer;
function setStatus(text, isError = false) {
  clearTimeout(statusTimer);
  $('status').textContent = text;
  $('status').className = isError ? 'error' : '';
  // Успех убираем сам, ошибку оставляем до следующего действия
  if (text && !isError && !text.endsWith('…')) statusTimer = setTimeout(() => setStatus(''), 4000);
}
$('status').onclick = () => setStatus('');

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

// Ориентир по цифрам, не диагноз
function category(sys, dia) {
  if (sys >= 140 || dia >= 90) return { id: 'high', name: 'Высокое' };
  if (sys >= 130 || dia >= 85) return { id: 'raised', name: 'Повышенное' };
  if (sys < 90 || dia < 60) return { id: 'low', name: 'Низкое' };
  return { id: 'ok', name: 'В норме' };
}

function plural(n, one, few, many) {
  const m = n % 100, d = n % 10;
  return `${n} ${m > 10 && m < 15 ? many : d === 1 ? one : d >= 2 && d <= 4 ? few : many}`;
}

function when(iso) {
  const d = new Date(iso), now = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (diff === 0) return `сегодня, ${time}`;
  if (diff === 1) return `вчера, ${time}`;
  const date = d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  return `${date}, ${time}`;
}

// ---------- семисегментные цифры, как на экране тонометра ----------
const DIGITS = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g', ' ': '' };
const DW = 34, DH = 60, DT = 6, GAP = 8;
const hbar = (cy) => [[7, cy], [10, cy - 3], [24, cy - 3], [27, cy], [24, cy + 3], [10, cy + 3]];
const vbar = (cx, y0, y1) => [[cx, y0], [cx + 3, y0 + 3], [cx + 3, y1 - 3], [cx, y1], [cx - 3, y1 - 3], [cx - 3, y0 + 3]];
const SEGMENTS = {
  a: hbar(DT / 2), g: hbar(DH / 2), d: hbar(DH - DT / 2),
  f: vbar(3, 7, 28), b: vbar(DW - 3, 7, 28),
  e: vbar(3, 32, 53), c: vbar(DW - 3, 32, 53),
};

function lcd(el, value, cells) {
  const text = value == null ? '-'.repeat(cells) : String(value).padStart(cells, ' ');
  const svg = svgEl('svg', {
    viewBox: `0 0 ${cells * (DW + GAP) + 7} ${DH}`,
    role: 'img',
    'aria-label': value == null ? 'нет данных' : String(value),
  });
  const body = svgEl('g', { transform: 'translate(7 0) skewX(-6)' });
  [...text].forEach((ch, i) => {
    const cell = svgEl('g', { transform: `translate(${i * (DW + GAP)} 0)` });
    for (const [name, pts] of Object.entries(SEGMENTS)) {
      cell.append(svgEl('polygon', { class: 'seg off', points: pts.map((p) => p.join(',')).join(' ') }));
    }
    for (const name of DIGITS[ch] ?? '') {
      cell.append(svgEl('polygon', { class: 'seg on', points: SEGMENTS[name].map((p) => p.join(',')).join(' ') }));
    }
    body.append(cell);
  });
  svg.append(body);
  el.replaceChildren(svg);
}

let shownId;
function showLatest(last) {
  lcd($('lcd-sys'), last?.sys, 3);
  lcd($('lcd-dia'), last?.dia, 3);
  lcd($('lcd-pulse'), last?.pulse, 3);
  const cat = last ? category(last.sys, last.dia) : null;
  $('latest-cat').textContent = cat ? cat.name : 'Нет записей';
  $('latest-cat').dataset.c = cat ? cat.id : '';
  $('latest-when').textContent = last ? when(last.time) : 'ждёт первого';
}

// ---------- график на «бумаге кардиограммы» ----------
const shortDate = (iso) => new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });

function drawChart(list) {
  const box = $('chart');
  box.replaceChildren();
  if (!list.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = 'За этот период записей нет. Добавь измерение выше.';
    box.append(p);
    return;
  }
  const W = Math.max(280, (box.clientWidth || 340) - 16), H = 210, L = 30, R = 16, T = 16, B = 26;
  const times = list.map((r) => new Date(r.time).getTime());
  const t0 = times[0], t1 = times[times.length - 1];
  const lo = Math.floor((Math.min(...list.map((r) => r.dia)) - 5) / 10) * 10;
  let hi = Math.ceil((Math.max(...list.map((r) => r.sys)) + 5) / 10) * 10;
  if (hi - lo < 40) hi = lo + 40;
  const x = (t) => L + (W - L - R) * (t1 === t0 ? 0.5 : (t - t0) / (t1 - t0));
  const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'График давления' });

  for (let gx = L; gx <= W - R; gx += 12) {
    const major = Math.round((gx - L) / 12) % 5 === 0;
    svg.append(svgEl('line', { class: major ? 'g2' : 'g1', x1: gx, x2: gx, y1: T, y2: H - B }));
  }
  for (let v = lo; v <= hi; v += 10) {
    svg.append(svgEl('line', { class: v % 20 === 0 ? 'g2' : 'g1', x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    if (v % 20 === 0) svg.append(svgEl('text', { x: L - 6, y: y(v) + 3, 'text-anchor': 'end' }, v));
  }
  for (const v of [140, 90]) {
    if (v > lo && v < hi) svg.append(svgEl('line', { class: 'limit', x1: L, x2: W - R, y1: y(v), y2: y(v) }));
  }

  const last = list.length - 1;
  for (const key of ['sys', 'dia']) {
    if (list.length > 1) {
      svg.append(svgEl('polyline', { class: `ln-${key}`, points: list.map((r, i) => `${x(times[i])},${y(r[key])}`).join(' ') }));
    }
    list.forEach((r, i) => {
      const dot = svgEl('circle', { class: `pt-${key}`, cx: x(times[i]), cy: y(r[key]), r: i === last ? 4.5 : 3 });
      dot.append(svgEl('title', {}, `${pretty(r.time)}: ${r.sys}/${r.dia}`));
      svg.append(dot);
    });
    const dy = key === 'sys' ? -9 : 17;
    svg.append(svgEl('text', { class: `lbl-${key}`, x: x(times[last]), y: y(list[last][key]) + dy, 'text-anchor': 'end' }, list[last][key]));
  }

  svg.append(svgEl('text', { x: L, y: H - 8 }, shortDate(list[0].time)));
  if (t1 !== t0 && shortDate(list[0].time) !== shortDate(list[last].time)) {
    svg.append(svgEl('text', { x: W - R, y: H - 8, 'text-anchor': 'end' }, shortDate(list[last].time)));
  }
  box.append(svg);
}

// ---------- плитки статистики ----------
function drawStats(list) {
  const avg = (v) => v.reduce((a, b) => a + b, 0) / v.length;
  const kinds = [['Среднее', avg], ['Минимум', (v) => Math.min(...v)], ['Максимум', (v) => Math.max(...v)]];
  const tile = (cls, text) => {
    const el = document.createElement(cls === 't-val' ? 'strong' : 'span');
    el.className = cls;
    el.textContent = text;
    return el;
  };
  $('stats').replaceChildren(...kinds.map(([name, fn]) => {
    const get = (key) => {
      const v = list.map((r) => r[key]).filter((n) => n != null);
      return v.length ? Math.round(fn(v)) : null;
    };
    const s = get('sys'), d = get('dia'), p = get('pulse');
    const el = document.createElement('div');
    el.className = 'tile';
    const cat = s != null ? category(s, d) : null;
    if (cat) el.dataset.c = cat.id;
    el.append(
      tile('t-name', name),
      tile('t-val', s != null ? `${s}/${d}` : '—'),
      tile('t-note', cat ? `${cat.name}${p != null ? `, пульс ${p}` : ''}` : 'нет данных'),
    );
    return el;
  }));
}

// ---------- отрисовка ----------
function render() {
  const list = lastDays(Number($('period').value));
  const last = records[records.length - 1];

  $('count').textContent = records.length ? plural(records.length, 'запись', 'записи', 'записей') : 'пока пусто';
  if ((last?.id ?? null) !== shownId) {
    shownId = last?.id ?? null;
    showLatest(last);
  }
  drawStats(list);
  drawChart(list);

  const rows = [...records].reverse().map((r) => {
    const tr = document.createElement('tr');
    const cat = category(r.sys, r.dia);

    const tdWhen = document.createElement('td');
    tdWhen.textContent = when(r.time);

    const tdVal = document.createElement('td');
    const val = document.createElement('span');
    val.className = 'val';
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.dataset.c = cat.id;
    val.append(dot, `${r.sys}/${r.dia}`);
    const note = document.createElement('small');
    note.textContent = cat.name;
    tdVal.append(val, note);

    const tdPulse = document.createElement('td');
    tdPulse.textContent = r.pulse ?? '—';

    const del = document.createElement('button');
    del.textContent = '×';
    del.title = 'Удалить';
    del.setAttribute('aria-label', `Удалить запись ${r.sys}/${r.dia}`);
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
    const tdDel = document.createElement('td');
    tdDel.append(del);

    tr.append(tdWhen, tdVal, tdPulse, tdDel);
    return tr;
  });

  if (!rows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 4;
    td.className = 'empty';
    td.textContent = 'Записей пока нет. Добавь первое измерение.';
    tr.append(td);
    rows.push(tr);
  }
  $('history').replaceChildren(...rows);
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
let resizeTimer;
addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(render, 150); });
for (const key of ['repo', 'token', 'aikey']) $(key).value = settings[key] || '';
refresh();
