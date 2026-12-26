'use strict';
{
const $ = id => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent, text) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  if (parent) parent.append(e);
  return e;
};
const node = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const bytes = n => { const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1000 && i < 4) { n /= 1024; i++; } return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${u[i]}`; };
const deg = t => t == null ? 'no sensor' : `${Math.round(t)}°C`;
const pct = p => p == null ? 'n/a' : `${Math.round(p)}%`;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let S = null, slow = null, hist = [], colors = {};

// ---- the board: two arrangements of the same parts ----
const LAYOUTS = {
  wide: { box: [1200, 640], big: 46, mid: 20, small: 16,
    parts: { cpu: [450, 150, 300, 300], gpu: [70, 225, 250, 215], mem: [880, 90, 250, 235], chip: [490, 516, 220, 104], disk: [880, 400, 250, 180], net: [70, 490, 250, 130], power: [480, 20, 240, 80], fan: [120, 30, 150, 150] },
    links: { gpu: 'M450 300H320', mem: 'M750 250H815L850 207H880', chip: 'M600 450V516', disk: 'M710 560H790L830 490H880', net: 'M490 568H400L385 555H320', power: 'M600 100V150' } },
  tall: { box: [680, 1280], big: 54, mid: 27, small: 23,
    parts: { cpu: [170, 190, 340, 340], gpu: [30, 600, 295, 270], mem: [355, 600, 295, 270], chip: [180, 930, 320, 122], disk: [355, 1100, 295, 160], net: [30, 1100, 295, 160], power: [290, 30, 360, 100], fan: [30, 25, 110, 110] },
    links: { gpu: 'M230 530V600', mem: 'M450 530V600', chip: 'M340 530V930', disk: 'M430 1052V1100', net: 'M250 1052V1100', power: 'M400 130V190' } } };
let L, ui = {}, paths = {}, layoutName, levels = [];

const label = (g, x, y, size, text, cls, anchor = 'start') => el('text', { x, y, 'font-size': size, class: cls || '', 'text-anchor': anchor }, g, text);
function chip(name, title) {
  const [x, y, w, h] = L.parts[name], g = el('g', {}, $('pcb'));
  for (let i = 1; i < 8; i++) { const px = x + w * i / 8; el('path', { class: 'pin', d: `M${px} ${y - 8}V${y}M${px} ${y + h}v8` }, g); }
  el('rect', { x, y, width: w, height: h, rx: 6, class: 'chip' }, g);
  if (title) label(g, x + 16, y + L.mid + 10, L.mid, title);
  return { g, x, y, w, h };
}
function level(g, x, y, w, h) { el('rect', { x, y, width: w, height: h, rx: 3, class: 'cell' }, g); const r = { x, y, w, h, now: 0, to: 0, fill: 'accent' }; levels.push(r); return r; }
function drawBoard() {
  const name = innerWidth < 900 ? 'tall' : 'wide';
  if (name === layoutName && ui.threads) return;
  layoutName = name; L = LAYOUTS[name]; ui = {}; paths = {}; levels = [];
  const pcb = $('pcb'); pcb.replaceChildren(); pcb.setAttribute('viewBox', `0 0 ${L.box.join(' ')}`);
  for (const k in L.links) paths[k] = el('path', { d: L.links[k], class: 'trace' }, pcb);
  const { big, mid, small } = L;

  let c = chip('cpu'); const n = S ? S.cpu.threads.length : 4, cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols);
  const top = mid + 26, area = c.h - top - big - small - 34, cw = (c.w - 32 - 8 * (cols - 1)) / cols, ch = (area - 8 * (rows - 1)) / rows;
  label(c.g, c.x + 16, c.y + mid + 10, mid, 'CPU'); ui.mhz = label(c.g, c.x + c.w - 16, c.y + mid + 10, small, '', 's', 'end');
  ui.threads = Array.from({ length: n }, (_, i) => level(c.g, c.x + 16 + (i % cols) * (cw + 8), c.y + top + Math.floor(i / cols) * (ch + 8), cw, ch));
  ui.cpu = label(c.g, c.x + 16, c.y + c.h - small - 24, big); ui.cpuT = label(c.g, c.x + c.w - 16, c.y + c.h - small - 24, mid + 6, '', '', 'end');
  ui.cpuN = label(c.g, c.x + 16, c.y + c.h - 14, small, '', 's');

  c = chip('gpu', 'GPU'); ui.gpu = label(c.g, c.x + 16, c.y + mid + 24 + big, big); ui.gpuT = label(c.g, c.x + c.w - 16, c.y + mid + 24 + big, mid + 2, '', '', 'end');
  ui.gpuL = Array.from({ length: 12 }, (_, i) => el('rect', { x: c.x + 16 + i * (c.w - 32) / 12, y: c.y + c.h - 2 * small - 58, width: (c.w - 32) / 12 - 5, height: 26, class: 'cell' }, c.g));
  ui.gpuN = label(c.g, c.x + 16, c.y + c.h - small - 18, small, '', 's'); ui.gpuS = label(c.g, c.x + 16, c.y + c.h - 12, small, '', 's');

  c = chip('mem', 'Memory'); ui.mem = label(c.g, c.x + 16, c.y + mid + 24 + big, big); ui.memT = label(c.g, c.x + c.w - 16, c.y + mid + 24 + big, mid + 2, '', '', 'end');
  ui.memL = Array.from({ length: 8 }, (_, i) => level(c.g, c.x + 16 + i * (c.w - 32) / 8, c.y + c.h - 2 * small - 78, (c.w - 32) / 8 - 6, 46));
  ui.memN = label(c.g, c.x + 16, c.y + c.h - small - 18, small, '', 's'); ui.swap = label(c.g, c.x + 16, c.y + c.h - 12, small, '', 's');

  c = chip('chip', 'Board'); ui.brdT = label(c.g, c.x + c.w - 16, c.y + mid + 12, mid + 4, '', '', 'end');
  ui.brdIO = label(c.g, c.x + 16, c.y + c.h - small - 16, small); ui.brdN = label(c.g, c.x + 16, c.y + c.h - 12, small, '', 's');

  c = chip('disk', 'Storage'); ui.dskT = label(c.g, c.x + c.w - 16, c.y + mid + 10, mid, '', '', 'end');
  el('rect', { x: c.x + 16, y: c.y + mid + 28, width: c.w - 32, height: 16, class: 'cell' }, c.g); ui.dskL = el('rect', { x: c.x + 16, y: c.y + mid + 28, width: 0, height: 16 }, c.g);
  ui.dskN = label(c.g, c.x + 16, c.y + mid + 54 + small, small); ui.dskIO = label(c.g, c.x + 16, c.y + c.h - 14, small, '', 's');

  c = chip('net', 'Network'); ui.netT = label(c.g, c.x + c.w - 16, c.y + mid + 10, mid, '', '', 'end');
  ui.down = label(c.g, c.x + 16, c.y + c.h - small - 24, small); ui.up = label(c.g, c.x + 16, c.y + c.h - 14, small);

  c = chip('power', 'Power'); ui.pwr = label(c.g, c.x + c.w - 16, c.y + mid + 10, mid, '', '', 'end'); ui.pwrN = label(c.g, c.x + 16, c.y + c.h - 14, small, '', 's');

  const [fx, fy, fw] = L.parts.fan, r = fw / 2, g = el('g', { transform: `translate(${fx + r} ${fy + r})` }, pcb);
  el('circle', { r, class: 'chip' }, g); ui.fan = [fx + r, fy + r, r];
  el('circle', { r: r * .3, class: 'chip' }, g); ui.rpm = label(pcb, fx + fw + 14, fy + r + 6, small, '', 's');
  for (const k in paths) { const p = paths[k], len = p.getTotalLength(); p.pts = Array.from({ length: 61 }, (_, i) => p.getPointAtLength(len * i / 60)); p.len = len; }
  fit();
}

const heat = t => t == null ? 'var(--ink)' : t >= 85 ? 'var(--red)' : t >= 72 ? 'var(--orange)' : 'var(--ink)';
const loadKey = p => p >= 88 ? 'red' : p >= 65 ? 'orange' : 'accent', load = p => `var(--${loadKey(p)})`;
const set = (e, t, fill) => { if (e.textContent !== t) e.textContent = t; if (fill) e.style.fill = fill; };
const setT = (e, t) => { set(e, deg(t), heat(t)); };

function paint() {
  if (!S) return;
  drawBoard();
  if (ui.threads.length !== S.cpu.threads.length) { layoutName = null; drawBoard(); }
  const { cpu, gpu, mem, board, disk, net, battery: b } = S, m = 100 * mem.used / mem.total;
  ui.threads.forEach((r, i) => { r.to = cpu.threads[i] / 100; r.fill = loadKey(cpu.threads[i]); });
  set(ui.cpu, pct(cpu.pct)); setT(ui.cpuT, cpu.temp); set(ui.mhz, `${(cpu.mhz / 1000).toFixed(1)} GHz`);
  set(ui.gpu, pct(gpu.pct)); setT(ui.gpuT, gpu.temp); set(ui.gpuS, gpu.shared ? 'Uses CPU sensor' : 'Own sensor');
  ui.gpuL.forEach((r, i) => { r.style.fill = (gpu.pct || 0) / 100 * 12 > i + .3 ? load(gpu.pct) : ''; });
  set(ui.mem, pct(m)); setT(ui.memT, mem.temp); set(ui.memN, `${bytes(mem.used)} of ${bytes(mem.total)}`); set(ui.swap, `Swap ${bytes(mem.swap)}`);
  ui.memL.forEach((r, i) => { r.to = Math.max(0, Math.min(1, m / 100 * 8 - i)); r.fill = loadKey(m); });
  setT(ui.brdT, board.temp); set(ui.brdIO, `I/O ${bytes(board.io)}/s`);
  setT(ui.dskT, disk.temp); ui.dskL.setAttribute('width', (L.parts.disk[2] - 32) * disk.used / disk.total); ui.dskL.style.fill = load(100 * disk.used / disk.total);
  set(ui.dskN, `${bytes(disk.used)} of ${bytes(disk.total)}`); set(ui.dskIO, `R ${bytes(disk.read)}/s  W ${bytes(disk.write)}/s`);
  setT(ui.netT, net.temp); set(ui.down, `Down ${bytes(net.down)}/s`); set(ui.up, `Up ${bytes(net.up)}/s`);
  set(ui.pwr, b ? pct(b.pct) : 'Mains'); set(ui.pwrN, b ? (b.status === 'Discharging' ? `On battery, ${b.watts} W` : b.status === 'Full' ? 'Plugged in, full' : `${b.status}, ${b.watts} W`) : 'No battery');
  set(ui.rpm, S.fan == null ? 'No fan sensor' : S.fan ? `${S.fan} rpm` : 'Fan off');
  if (slow) { set(ui.cpuN, slow.cpu_name); set(ui.gpuN, slow.gpu_name); set(ui.brdN, slow.board ? `${slow.machine.split(' ')[0]} ${slow.board}` : 'Chipset sensor'); }

  $('top').replaceChildren(...S.top.map(p => { const tr = node('tr'); tr.append(node('td', p.n > 1 ? `${p.name} (${p.n})` : p.name), node('td', `${p.cpu.toFixed(1)}%`), node('td', bytes(p.mem))); return tr; }));
  const up = S.uptime, days = Math.floor(up / 86400), hrs = Math.floor(up % 86400 / 3600), min = Math.floor(up % 3600 / 60);
  $('sub').textContent = `${slow ? `${slow.machine}, Omarchy ${slow.omarchy}` : 'Reading this computer'}, up ${days ? `${days}d ` : ''}${hrs}h ${min}m`;
  if (slow) facts();
  if (calm.matches) { levels.forEach(l => { l.now = l.to; }); draw(0); }
  chart($('g-load'), [[1, 'CPU', 'var(--accent)'], [2, 'GPU', 'var(--magenta)'], [3, 'Memory', 'var(--green)']], 0, 100, '%');
  chart($('g-temp'), [[4, 'CPU', 'var(--accent)'], [5, 'Memory', 'var(--green)'], [6, 'Board', 'var(--orange)']], 20, 100, '°');
}

function facts() {
  const b = S.battery, rows = [
    ['Computer name', slow.host], ['Kernel', slow.kernel], ['Omarchy', slow.omarchy], ['Mainboard', `${slow.board}, BIOS ${slow.bios}`],
    ['Load average', S.cpu.load.map(x => x.toFixed(2)).join('  ')], ['Packages', slow.packages.toLocaleString()],
    ['Updates waiting', `${slow.pending.toLocaleString()}${slow.pending_checked ? `, list from ${new Date(slow.pending_checked * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}`]];
  if (b && b.health) rows.push(['Battery health', `${b.health}% of original capacity`]);
  $('facts').replaceChildren(...rows.flatMap(([k, v]) => [node('dt', k), node('dd', v)]));
}

function chart(svg, series, lo, hi, unit) {
  const w = svg.clientWidth, h = svg.clientHeight, R = 118, B = 24; if (!w) return;
  svg.replaceChildren(); svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const now = S.t, X = t => 38 + (w - 38 - R) * (1 - (now - t) / 300), Y = v => 10 + (h - 10 - B) * (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo));
  for (let i = 0; i < 3; i++) { const v = lo + (hi - lo) * i / 2; el('path', { d: `M38 ${Y(v)}H${w - R}`, stroke: 'var(--line)' }, svg); el('text', { x: 0, y: Y(v) + 4 }, svg, v + unit); }
  el('text', { x: 38, y: h - 4 }, svg, '5 min ago'); el('text', { x: w - R, y: h - 4, 'text-anchor': 'end' }, svg, 'now');
  const ends = [];
  for (const [i, name, color] of series) {
    const pts = hist.filter(r => r[i] != null && now - r[0] <= 300);
    if (!pts.length) continue;
    el('polyline', { points: pts.map(r => `${X(r[0]).toFixed(1)},${Y(r[i]).toFixed(1)}`).join(' '), fill: 'none', stroke: color, 'stroke-width': 2.5, 'stroke-linejoin': 'round' }, svg);
    const v = pts.at(-1)[i]; ends.push({ y: Y(v) + 4, text: `${name} ${Math.round(v)}${unit}`, color });
  }
  ends.sort((a, b) => a.y - b.y); ends.forEach((e, i) => { if (i && e.y < ends[i - 1].y + 18) e.y = ends[i - 1].y + 18; });
  const over = ends.length ? Math.max(0, ends.at(-1).y - (h - B)) : 0;
  for (const e of ends) { el('rect', { x: w - R + 8, y: e.y - over - 10, width: 10, height: 10, fill: e.color }, svg); el('text', { x: w - R + 24, y: e.y - over }, svg, e.text).style.fill = 'var(--ink)'; }
}

const when = t => new Date(t * 1000).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const ago = t => { const m = Math.max(0, (Date.now() / 1000 - t) / 60); return m < 60 ? `${Math.round(m)} min ago` : m < 2880 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`; };
function paintCrash() {
  const c = slow.crash, l = c && c.last;
  $('crash').classList.toggle('calm', !l); $('c-diag').hidden = $('c-edit').hidden = !l;
  if (!l) { $('c-title').textContent = c ? 'No crashes on record' : 'Crash history unavailable'; $('c-when').textContent = c ? '' : 'coredumpctl did not answer.'; $('c-kind').textContent = $('c-cause').textContent = ''; }
  else {
    $('c-title').textContent = `${l.name} crashed last`; $('c-when').textContent = `${when(l.time)}, ${ago(l.time)}`;
    $('c-kind').textContent = `${l.diagnosed ? 'Diagnosed cause' : 'Likely meaning, not diagnosed yet'} (${l.signal}, PID ${l.pid})`; $('c-cause').textContent = l.cause; $('c-edit').textContent = l.diagnosed ? 'Edit the cause' : 'Record the cause';
  }
  $('w-title').textContent = `${c ? c.week_total : 0} crashes in the past seven days`;
  const max = c && c.week.length ? c.week[0][1] : 1;
  $('w-bars').replaceChildren(...(c ? c.week : []).map(([n, k]) => { const d = node('div'), i = node('i'); i.style.width = `${100 * k / max}%`; d.append(node('span', n), i, node('b', k)); return d; }));
  $('c-list').replaceChildren(...(c ? c.recent : []).map(r => { const li = node('li'); li.append(node('span', `${r.name}, ${r.signal}`), node('span', when(r.time))); return li; }));
}

let themeKey, wallKey, slowKey;
function paintTheme(t) {
  const key = JSON.stringify(t); if (key === themeKey) return; themeKey = key;
  const c = colors = t.colors, root = document.documentElement.style;
  for (const [v, k] of Object.entries({ bg: 'background', ink: 'foreground', accent: 'accent', red: 'red', yellow: 'yellow', orange: 'orange', green: 'green', cyan: 'cyan', magenta: 'magenta' })) c[k] ? root.setProperty('--' + v, c[k]) : root.removeProperty('--' + v);
  const lum = h => { const f = i => { const x = parseInt(h.slice(i, i + 2), 16) / 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }; return .2126 * f(1) + .7152 * f(3) + .0722 * f(5); };
  if (c.accent) root.setProperty('--on', lum(c.accent) > .19 ? '#0b0c10' : '#ffffff');
  root.colorScheme = c.mode === 'light' ? 'light' : 'dark';
  $('t-name').textContent = t.name;
  $('swatches').replaceChildren(...['background', 'foreground', 'accent', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'magenta'].filter(k => c[k]).map(k => { const i = node('i'); i.style.background = c[k]; i.title = `${k} ${c[k]}`; return i; }));
  if (wallKey !== t.wallpaper + t.wall_id) { wallKey = t.wallpaper + t.wall_id; $('wall').src = '/wallpaper?v=' + encodeURIComponent(wallKey); }
  pickTheme(); pulse = c.foreground || '#c0caf5'; trace = getComputedStyle($('pcb').querySelector('.trace')).stroke; hub = getComputedStyle($('pcb').querySelector('.chip')).fill;
}
function pickTheme() { const o = [...$('t-pick').options].find(o => o.value.toLowerCase() === $('t-name').textContent.toLowerCase()); if (o) $('t-pick').value = o.value; }
function paintSlow() {
  $('host').textContent = slow.host; $('t-font').textContent = `Font: ${slow.font}`; if (slow.font) document.documentElement.style.setProperty('--font', JSON.stringify(slow.font));
  $('update').textContent = slow.pending ? `Update Omarchy (${slow.pending})` : 'Update Omarchy';
  const key = slow.themes.join(); if (key !== slowKey) { slowKey = key; $('t-pick').replaceChildren(...slow.themes.map(t => new Option(t, t))); pickTheme(); }
  paintCrash();
}

// ---- motion: pulses along the traces, rings of heat from the CPU, the fan ----
const cv = $('flow'), g2 = cv.getContext('2d'); let M = null, pulse = '#fff', trace = '#888', hub = '#444', dots = [], rings = [], angle = 0, last = 0, ringDue = 0; const due = {};
function fit() { const r = cv.getBoundingClientRect(), d = Math.min(devicePixelRatio, 1); cv.width = r.width * d; cv.height = r.height * d; const m = $('pcb').getScreenCTM(); if (m) M = [m.a * d, (m.e - r.left) * d, (m.f - r.top) * d]; }
const flow = n => n < 2000 ? 0 : Math.min(1, Math.log10(n / 2000) / 4.3);
function activity() { const io = flow(S.disk.read + S.disk.write), n = flow(S.net.down + S.net.up); return { gpu: (S.gpu.pct || 0) / 100, mem: S.cpu.pct / 100, disk: io, net: n, chip: Math.max(io, n), power: .25 + S.cpu.pct / 200 }; }
function frame(t) {
  requestAnimationFrame(frame);
  if (t - last < 41 || document.hidden || calm.matches || !S || !M || scrollY > cv.clientHeight + cv.parentElement.offsetTop) return;
  const dt = Math.min(.1, (t - last) / 1000); last = t; draw(dt);
}
const blade = new Path2D('M0 0C.3 -.3 .35 -.7 .1 -.9C-.1 -.6 -.05 -.3 0 0Z');
function draw(dt) {
  if (!M) return;
  g2.setTransform(1, 0, 0, 1, 0, 0); g2.clearRect(0, 0, cv.width, cv.height); g2.setTransform(M[0], 0, 0, M[0], M[1], M[2]);
  for (const l of levels) { l.now += (l.to - l.now) * Math.min(1, dt * 5); const h = l.h * l.now; g2.fillStyle = colors[l.fill] || pulse; g2.fillRect(l.x, l.y + l.h - h, l.w, h); }
  if (S.fan) angle = (angle + dt * Math.min(400, S.fan / 10)) % 360;
  const [fx, fy, fr] = ui.fan; g2.fillStyle = trace;
  for (let i = 0; i < 9; i++) { g2.save(); g2.translate(fx, fy); g2.rotate((angle + i * 40) * Math.PI / 180); g2.scale(fr, fr); g2.translate(.0, -.02); g2.fill(blade); g2.restore(); }
  g2.fillStyle = hub; g2.beginPath(); g2.arc(fx, fy, fr * .3, 0, 7); g2.fill();
  if (!dt) return;
  const act = activity();
  for (const k in paths) { const a = act[k]; due[k] = (due[k] || 0) - dt; if (a > .01 && due[k] <= 0) { due[k] = .9 - .78 * a; dots.push({ k, p: 0, v: (70 + 260 * a) / paths[k].len, back: k === 'mem' || k === 'disk' || k === 'net' ? Math.random() < .5 : k === 'power' ? false : Math.random() < .3 }); } }
  g2.fillStyle = pulse;
  dots = dots.filter(d => (d.p += d.v * dt) < 1 && paths[d.k]);
  for (const d of dots) { const q = paths[d.k].pts[Math.round((d.back ? 1 - d.p : d.p) * 60)]; g2.beginPath(); g2.arc(q.x, q.y, 6, 0, 7); g2.fill(); }
  ringDue -= dt; if (ringDue <= 0) { ringDue = 2.6 - 2 * S.cpu.pct / 100; rings.push(0); }
  const [x, y, w, h] = L.parts.cpu; g2.lineWidth = 3; g2.strokeStyle = S.cpu.temp >= 85 ? colors.red || pulse : S.cpu.temp >= 72 ? colors.orange || pulse : colors.accent || pulse;
  rings = rings.map(r => r + dt * .55).filter(r => r < 1);
  for (const r of rings) { const o = 10 + r * 30; g2.globalAlpha = (1 - r) * .75; g2.beginPath(); g2.roundRect(x - o, y - o, w + 2 * o, h + 2 * o, 8 + o / 2); g2.stroke(); }
  g2.globalAlpha = 1;
}

// ---- actions ----
let noteTimer;
function say(text) { const n = $('note'); n.textContent = text; n.hidden = false; clearTimeout(noteTimer); noteTimer = setTimeout(() => { n.hidden = true; }, 6000); }
async function act(name, body = {}, done) {
  try {
    const r = await fetch('/do/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Command-Center': '1' }, body: JSON.stringify(body) });
    const j = await r.json(); if (!r.ok) throw Error(j.error); if (done) say(done); return true;
  } catch (e) { say(`That didn't work: ${e.message}`); return false; }
}
const said = { update: 'Opening the update in a terminal. It will ask for your password there.', btop: 'Opening btop.', diagnose: 'Opening your agent to diagnose the crash.', nightlight: 'Night light toggled.', wallpaper: 'Switching wallpaper.' };
document.querySelectorAll('[data-do]').forEach(b => b.addEventListener('click', () => act(b.dataset.do, {}, said[b.dataset.do])));
$('t-set').addEventListener('click', () => act('theme', { name: $('t-pick').value }, `Applying ${$('t-pick').value}.`));
let noteKey;
$('c-edit').addEventListener('click', () => { const l = slow.crash.last; noteKey = l.key; $('c-text').value = l.diagnosed ? l.cause : ''; $('c-form').hidden = false; $('c-text').focus(); });
$('c-cancel').addEventListener('click', () => { $('c-form').hidden = true; });
$('c-form').addEventListener('submit', async e => { e.preventDefault(); if (await act('note', { key: noteKey, text: $('c-text').value }, 'Cause saved.')) $('c-form').hidden = true; });

// ---- live data ----
let es;
function connect() {
  if (es) return;
  es = new EventSource('/events');
  es.onmessage = m => {
    const d = JSON.parse(m.data); S = d.fast;
    if (d.history) hist = d.history; else hist.push([S.t, S.cpu.pct, S.gpu.pct, 100 * S.mem.used / S.mem.total, S.cpu.temp, S.mem.temp, S.board.temp]);
    if (hist.length > 320) hist.shift();
    paintTheme(d.theme); if (d.slow) { slow = d.slow; paintSlow(); } paint();
  };
  es.onerror = () => { $('sub').textContent = 'Lost the connection to the Command Center service. Retrying.'; };
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { es?.close(); es = null; } else connect(); });
const ro = new ResizeObserver(() => { drawBoard(); fit(); paint(); }); ro.observe($('board'));
drawBoard(); connect(); requestAnimationFrame(frame);
}
