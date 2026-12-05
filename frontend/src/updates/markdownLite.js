// GitHub sürüm notları için küçük, GÜVENLİ bir Markdown alt kümesi. HTML ÜRETMEZ: çıktı düz bir ağaçtır (bloklar + satır içi
// parçalar); çizici (ReleaseNotes.jsx) bunu React öğelerine çevirir. Ham HTML etiketleri düz metin kalır, HTML yorumları atılır,
// köprülerde yalnız https:// kabul edilir (başkası düz metne döner).
//
// Desteklenen: **kalın**, `kod`, [metin](https://…), "- " / "* " madde işaretleri, ``` kod blokları, # başlıklar, paragraflar.
// Gerisi (tablolar, resimler, iç içe listeler…) paragraf metni olarak kalır — notlar okunur, bozulmaz.

const COMMENT = /<!--[\s\S]*?-->/g;
// Köprü adresi bir düzey iç parantez taşıyabilir: .../Foo_(bar) ve javascript:alert(1) kesilmeden TEK köprü olarak okunur.
const INLINE = /\*\*([^*]+?)\*\*|`([^`]+?)`|\[([^\]]+?)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g;

/** @returns {Array<{type: 'text'|'bold'|'code'|'link', text: string, href?: string}>} */
export function parseInline(source) {
  const out = [];
  let last = 0;
  const text = String(source ?? '');
  for (const match of text.matchAll(INLINE)) {
    if (match.index > last) out.push({ type: 'text', text: text.slice(last, match.index) });
    if (match[1] !== undefined) out.push({ type: 'bold', text: match[1] });
    else if (match[2] !== undefined) out.push({ type: 'code', text: match[2] });
    else if (/^https:\/\//i.test(match[4])) out.push({ type: 'link', text: match[3], href: match[4] });
    else out.push({ type: 'text', text: match[3] });                       // https dışı köprü: yalnız görünen metin
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) });
  return out;
}

/**
 * @returns {Array<{type:'p'|'h'|'ul'|'code', inline?: object[], items?: object[][], text?: string, level?: number}>}
 */
export function parseBlocks(markdown) {
  const lines = String(markdown ?? '').replace(COMMENT, '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let paragraph = [];
  let list = null;
  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ type: 'p', inline: parseInline(paragraph.join(' ')) });
    paragraph = [];
  };
  const flushList = () => {
    if (list) blocks.push({ type: 'ul', items: list });
    list = null;
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      flushParagraph();
      flushList();
      const code = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      blocks.push({ type: 'code', text: code.join('\n') });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*\S)\s*$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({ type: 'h', level: heading[1].length, inline: parseInline(heading[2]) });
      continue;
    }
    const item = /^\s*[-*]\s+(.*\S)\s*$/.exec(line);
    if (item) {
      flushParagraph();
      list = list || [];
      list.push(parseInline(item[1]));
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }
    if (list && /^\s+\S/.test(line)) {                                      // maddenin devam satırı
      list[list.length - 1] = [...list[list.length - 1], ...parseInline(` ${line.trim()}`)];
      continue;
    }
    flushList();
    paragraph.push(line.trim());
  }
  flushParagraph();
  flushList();
  return blocks;
}

const plain = (inline) => (inline || []).map((p) => p.text).join('').trim();
/** Bir bloğun "bölüm başlığı" olup olmadığı: `# Başlık` ya da yalnızca **kalın** yazan paragraf (GitHub notlarının New/Fixed/Other'ı). */
function sectionTitleOf(block) {
  if (block.type === 'h') return plain(block.inline);
  if (block.type === 'p' && block.inline.length === 1 && block.inline[0].type === 'bold') return block.inline[0].text.trim();
  return null;
}

const TECHNICAL_START = /^(windows \(x64\)|sha-?256|licen[cs]e texts)/i;

/**
 * Sürüm notu → okunur bölümler. `sections[0].title === null` olabilir (girişteki serbest metin). Sağlama toplamı / lisans / "Windows
 * (x64): installer…" gibi okurun işine yaramayan satırlar `technical`a ayrılır (varsayılan kapalı bir "Teknik" bölümü).
 * @returns {{sections: Array<{title: string|null, blocks: object[]}>, technical: object[]}}
 */
export function noteSections(markdown) {
  const blocks = parseBlocks(markdown);
  const technical = [];
  const sections = [];
  let current = { title: null, blocks: [] };
  const push = () => {
    if (current.blocks.length || current.title) sections.push(current);
  };
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const title = sectionTitleOf(block);
    const text = block.type === 'p' ? plain(block.inline) : '';
    if (block.type === 'p' && TECHNICAL_START.test(text)) {
      technical.push(block);
      if (/sha-?256/i.test(text) && blocks[i + 1]?.type === 'code') {      // sağlama toplamı başlığının ardındaki kod bloğu
        technical.push(blocks[i + 1]);
        i += 1;
      }
      continue;
    }
    if (title) {
      push();
      current = { title, blocks: [] };
      continue;
    }
    if (block.type === 'code' && /^[0-9a-f]{64}\s/m.test(block.text)) {      // tek başına kalmış sağlama toplamı bloğu
      technical.push(block);
      continue;
    }
    current.blocks.push(block);
  }
  push();
  return { sections, technical };
}
