// Reads the panel as TEXT: what is written, row by row and left to right, plus the layout faults a picture would show.
const VIEW = { w: 376, h: 560 };
const CONTROL = 'button, input, select, textarea, [role="menuitem"], [role="menuitemradio"], [role="switch"], [role="slider"], [role="tab"], [role="radio"], a[href]';
const squeeze = (value) => String(value || '').replace(/\s+/g, ' ').trim();

function shown(el) {
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    if (node.getAttribute('aria-hidden') === 'true' && node !== el) return false;
  }
  const box = el.getBoundingClientRect();
  return box.width > 2 && box.height > 2;
}

const scrollers = (root) => [...root.querySelectorAll('*')].filter((el) => {
  const style = getComputedStyle(el);
  return /(auto|scroll)/.test(style.overflowY) && el.scrollHeight - el.clientHeight > 1 && shown(el);
});

function scrollerOf(el, list) {
  return list.find((box) => box !== el && box.contains(el)) || null;
}

function describe(el) {
  // content-visibility leaves innerText empty for rows it has not painted: the text is still on the control.
  const own = squeeze(el.innerText) || squeeze(el.textContent);
  const aria = squeeze(el.getAttribute('aria-label'));
  const role = el.getAttribute('role');
  if (el.matches('input, textarea')) return `{${squeeze(el.value) || squeeze(el.placeholder) || aria}}`;
  if (el.matches('select')) return `▾ ${squeeze(el.selectedOptions?.[0]?.textContent)}`;
  if (role === 'slider') return `═ ${aria || 'kaydırıcı'} (${el.getAttribute('aria-valuetext') || el.getAttribute('aria-valuenow') || '?'}) ═`;
  if (role === 'switch') return `${el.getAttribute('aria-checked') === 'true' ? '(●)' : '(○)'} ${aria || own}`;
  const name = own || (aria ? `◇${aria}` : '◇?');
  if (role === 'tab') return el.getAttribute('aria-selected') === 'true' ? `⟨${name}⟩` : ` ${name} `;
  const on = el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-checked') === 'true';
  return `[${on ? '● ' : ''}${name}]`;
}

export function dumpPanel() {
  // Menus live in document.body, next to the panel.
  const root = document.body;
  const boxes = scrollers(root);
  const entries = [];
  const faults = [];
  let tiny = 0;

  const add = (el, text) => {
    const box = el.getBoundingClientRect();
    const scroller = scrollerOf(el, boxes);
    let fold = false;
    if (scroller) {
      const clip = scroller.getBoundingClientRect();
      if (box.bottom <= clip.top) return;
      fold = box.top >= Math.min(clip.bottom, VIEW.h) - 4;
    }
    entries.push({ x: box.left, y: box.top + box.height / 2, top: box.top, bottom: box.bottom, text, fold });
  };

  const controls = [...root.querySelectorAll(CONTROL)].filter(shown);
  for (const el of controls) {
    if (controls.some((other) => other !== el && other.contains(el))) continue;
    add(el, describe(el));
    const box = el.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    const scroller = scrollerOf(el, boxes);
    const inside = cx >= 0 && cx <= VIEW.w && cy >= 0 && cy <= VIEW.h;
    if (!inside && !scroller) faults.push(`GÖRÜNMEZ (panel dışında): ${describe(el)} @ y=${Math.round(box.top)}`);
    else if (inside && !scroller) {
      const hit = document.elementFromPoint(cx, cy);
      if (hit && !el.contains(hit) && !hit.contains(el) && !hit.closest('[data-taskbar-portal]')) faults.push(`ÖRTÜLÜ (tıklanamaz): ${describe(el)} @ ${Math.round(cx)},${Math.round(cy)}`);
    }
    if (inside && (box.width < 24 || box.height < 24)) faults.push(`KÜÇÜK HEDEF ${Math.round(box.width)}×${Math.round(box.height)}: ${describe(el)}`);
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = squeeze(node.textContent);
    const el = node.parentElement;
    if (!text || el.closest('script, style') || !shown(el)) continue;
    if (parseFloat(getComputedStyle(el).fontSize) < 10.5) tiny += 1;
    if (el.closest(CONTROL) || el.matches('option')) continue;
    add(el, text);
  }

  for (const el of root.querySelectorAll('*')) {
    const style = getComputedStyle(el);
    if (style.textOverflow !== 'ellipsis' || el.scrollWidth <= el.clientWidth + 1 || !shown(el)) continue;
    faults.push(`KESİLEN YAZI: "${squeeze(el.textContent).slice(0, 60)}"`);
  }

  entries.sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = [];
  for (const entry of entries) {
    const row = rows.at(-1);
    if (row && Math.abs(row.y - entry.y) < 10 && row.fold === entry.fold) row.items.push(entry);
    else rows.push({ y: entry.y, fold: entry.fold, items: [entry] });
  }
  const lines = rows.map((row) => ({
    y: Math.round(Math.min(...row.items.map((item) => item.top))),
    fold: row.fold,
    text: row.items.sort((a, b) => a.x - b.x).map((item) => item.text).join('  '),
  }));

  const visibleBottom = Math.max(0, ...entries.filter((e) => !e.fold).map((e) => Math.min(e.bottom, VIEW.h)));
  // An open menu: where it went relative to the row that opened it, and whether it scrolls.
  const menus = [];
  const opener = document.querySelector('[data-setting][aria-expanded="true"]');
  const menu = document.querySelector('[data-taskbar-portal] [role="dialog"]');
  if (opener && menu) {
    const row = opener.getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    const side = box.top >= row.bottom - 1 ? 'ALTINDA' : box.bottom <= row.top + 1 ? 'ÜSTÜNDE' : 'SATIRIN ÜSTÜNE BİNMİŞ';
    const hidden = menu.scrollHeight - menu.clientHeight;
    menus.push(`${opener.dataset.setting}: satır y=${Math.round(row.top)}–${Math.round(row.bottom)}, menü ${side} y=${Math.round(box.top)}–${Math.round(box.bottom)}${hidden > 1 ? `, içinde kayar (${hidden} px)` : ''}`);
    if (box.top < 0 || box.bottom > VIEW.h) faults.push(`MENÜ PANELDEN TAŞIYOR: ${opener.dataset.setting}`);
  }

  // The biggest hole between two rows that are on screen: "a panel left half empty".
  let gap = 0;
  let lowest = 0;
  for (const entry of entries.filter((e) => !e.fold).sort((a, b) => a.top - b.top)) {
    if (lowest) gap = Math.max(gap, entry.top - lowest);
    lowest = Math.max(lowest, entry.bottom);
  }
  return {
    menus,
    gap: Math.round(gap),
    lines,
    faults: [...new Set(faults)],
    tiny,
    blankBottom: Math.round(VIEW.h - visibleBottom),
    scroll: boxes.map((el) => {
      const box = el.getBoundingClientRect();
      return { top: Math.round(box.top), visible: el.clientHeight, content: el.scrollHeight, hidden: el.scrollHeight - el.clientHeight };
    }),
  };
}
