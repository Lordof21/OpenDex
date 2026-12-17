// Belge önizlemesi (PDF, DOCX, XLSX, PPTX): salt okunur, TAMAMEN BELLEKTE. Baytlar /api/fs/content'ten `fetch` ile bir
// ArrayBuffer'a alınır, tarayıcıda çözülür ve çizilir; ne arka uç ne tarayıcı diske yazar (fsApi.fetchBytes: no-store).
// Dosya ancak kullanıcı "Bilgisayara kaydet"/indir derse diske gider. Düzenleme yok: düzenlemek için telefondaki uygulama
// ya da bilgisayara kaydedip açmak. Çözücüler (pdf.js, mammoth, read-excel-file, fflate) ilk kullanımda yüklenir.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { ApiError } from '../lib/api.js';
import { DOC_PREVIEW_MAX_BYTES } from './fileTypes.js';
import { fetchBytes } from './fsApi.js';
import { openPdf } from './documents/pdfDocument.js';
import { docxToDocument } from './documents/docxDocument.js';
import { SHEET_MAX_COLS, SHEET_MAX_ROWS, formatCell, readWorkbook } from './documents/workbook.js';
import { readSlides } from './documents/slides.js';
import PreviewFailed from './PreviewFailed.jsx';
import { t } from '../i18n/index.js';
import { isImeKey } from '../lib/ime.js';

const READ_ONLY_NOTE = t('files.salt_okunur_onizleme_duzenlemek_icin');

function messageOf(err) {
  if (err?.code === 'too_large') return t('files.dosya_onizleme_icin_cok_buyuk');
  if (err?.code === 'password' || err?.code === 'invalid') return err.message;
  if (err instanceof ApiError) return err.message;
  return t('files.belge_okunamadi_bozuk_parola_korumali');
}

/** Baytları getirir ve `convert` ile çözer. `dispose(değer)`: bileşen kalkınca (ya da dosya değişince) bırakılacak kaynak. */
function useDocument(loc, entry, convert, dispose) {
  const [state, setState] = useState({ status: 'loading' });
  useEffect(() => {
    const ctrl = new AbortController();
    let gone = false;
    let value;
    setState({ status: 'loading' });
    (async () => {
      value = await convert(await fetchBytes(loc, DOC_PREVIEW_MAX_BYTES, ctrl.signal));
      if (gone) { dispose?.(value); value = undefined; return; }
      setState({ status: 'ready', value });
    })().catch((err) => { if (!gone && err?.name !== 'AbortError') setState({ status: 'error', message: messageOf(err) }); });
    return () => { gone = true; ctrl.abort(); if (value !== undefined) dispose?.(value); };
  }, [loc.provider, loc.path, loc.device, entry.mtime, entry.size]);                // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

function Frame({ state, onOpen, children }) {
  if (state.status === 'loading') return <LoaderCircle className="size-6 animate-spin text-muted-foreground motion-reduce:animate-none" aria-label={t('common.yukleniyor')} />;
  if (state.status === 'error') return <PreviewFailed message={state.message} onOpen={onOpen} />;
  return (
    <div className="flex h-full w-full max-w-4xl flex-col">
      <div className="min-h-0 flex-1">{children}</div>
      <p className="mt-1.5 text-center text-[11px] text-scrim-foreground/70">{READ_ONLY_NOTE}</p>
    </div>
  );
}

// ── PDF ────────────────────────────────────────────────────────────────────────────────────────────
function PdfPage({ pdf, number, width, ratio, near, observeRef }) {
  const canvas = useRef(null);

  // Yalnız görünürlüğe yakın sayfalar çizilir; uzaklaşınca canvas boşaltılır ve pdf.js sayfa kaynakları temizlenir.
  useEffect(() => {
    if (!near || !width || !canvas.current) return undefined;
    const target = canvas.current;
    const job = pdf.render(number, target, width);
    job.catch(() => {});
    return () => {
      job.cancel();
      target.width = 0;
      target.height = 0;
    };
  }, [near, width, pdf, number]);

  return (
    <div ref={observeRef} style={{ width, minHeight: width * ratio }} className="mx-auto mb-3 bg-white shadow-window" data-page={number}>
      {near && <canvas ref={canvas} className="block" aria-label={t('files.sayfa_number', { number })} />}
    </div>
  );
}

function PdfPages({ pdf }) {
  const [host, setHost] = useState(null);
  const [width, setWidth] = useState(0);
  const [ratio, setRatio] = useState(1.414);
  const [nearPages, setNearPages] = useState(() => (
    typeof IntersectionObserver === 'undefined' ? new Set([1, 2, 3]) : new Set()
  ));
  const observerRef = useRef(null);
  const nodesRef = useRef(new Map());
  const evictedCountRef = useRef(0);

  useEffect(() => {
    if (!host) return undefined;
    const measure = () => setWidth(Math.max(240, Math.min(Math.floor(host.clientWidth - 24), 900)));
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [host]);

  // Single shared IntersectionObserver across all pages (replaces N observers on N-page PDFs) with tighter 300px margin.
  useEffect(() => {
    if (!host || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      let leftCount = 0;
      setNearPages((prev) => {
        let next = null;
        for (const entry of entries) {
          const n = Number(entry.target.dataset.page);
          if (!Number.isFinite(n)) continue;
          if (entry.isIntersecting && !prev.has(n)) {
            next ??= new Set(prev);
            next.add(n);
          } else if (!entry.isIntersecting && prev.has(n)) {
            next ??= new Set(prev);
            next.delete(n);
            leftCount += 1;
          }
        }
        return next || prev;
      });
      if (leftCount > 0) {
        evictedCountRef.current += leftCount;
        if (evictedCountRef.current >= 12) {
          evictedCountRef.current = 0;
          pdf.cleanup?.();
        }
      }
    }, { root: host, rootMargin: '300px 0px' });
    observerRef.current = observer;
    nodesRef.current.forEach((el) => observer.observe(el));
    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, [host, pdf]);

  useEffect(() => { let live = true; pdf.pageRatio(1).then((r) => { if (live && r > 0) setRatio(r); }).catch(() => {}); return () => { live = false; }; }, [pdf]);
  const numbers = useMemo(() => Array.from({ length: pdf.pageCount }, (_, i) => i + 1), [pdf]);
  const bindPage = (n) => (el) => {
    const prev = nodesRef.current.get(n);
    if (prev && prev !== el) observerRef.current?.unobserve(prev);
    if (el) {
      nodesRef.current.set(n, el);
      observerRef.current?.observe(el);
    } else {
      nodesRef.current.delete(n);
    }
  };
  return (
    <div ref={setHost} tabIndex={0} aria-label={t('files.pdf_pagecount_sayfa', { pageCount: pdf.pageCount })} className="dex-scroll h-full overflow-auto rounded-lg bg-muted/40 p-3">
      {numbers.map((n) => (
        <PdfPage key={n} pdf={pdf} number={n} width={width} ratio={ratio} near={nearPages.has(n)} observeRef={bindPage(n)} />
      ))}
    </div>
  );
}

export function PdfBody({ loc, entry, onOpen }) {
  const state = useDocument(loc, entry, openPdf, (pdf) => pdf.destroy());
  return <Frame state={state} onOpen={onOpen}>{state.status === 'ready' && <PdfPages pdf={state.value} />}</Frame>;
}

// ── DOCX ───────────────────────────────────────────────────────────────────────────────────────────
export function DocxBody({ loc, entry, onOpen }) {
  const state = useDocument(loc, entry, docxToDocument);
  const doc = state.status === 'ready' ? state.value : null;
  return (
    <Frame state={state} onOpen={onOpen}>
      {doc && (doc.empty
        ? <p className="grid h-full place-items-center text-sm opacity-80">{t('files.bu_belgede_gosterilecek_icerik_yok')}</p>
        // sandbox="" (hiçbir izin yok): betik çalışmaz, form/pencere/gezinme yok, kaynak ayrı bir köken. srcDoc kendi CSP'sini taşır.
        : <iframe title={t('files.belge_name', { name: entry.name })} sandbox="" srcDoc={doc.srcdoc} className="h-full w-full rounded-lg bg-white" />)}
    </Frame>
  );
}

// ── XLSX ───────────────────────────────────────────────────────────────────────────────────────────
export function columnName(index) {
  let n = index;
  let out = '';
  do { out = String.fromCharCode(65 + (n % 26)) + out; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return out;
}

function SheetTable({ sheet }) {
  const cols = Math.min(sheet.totalCols, SHEET_MAX_COLS);
  const cut = sheet.totalRows > sheet.rows.length || sheet.totalCols > cols;
  return (
    <div className="flex h-full flex-col">
      <div className="dex-scroll min-h-0 flex-1 overflow-auto rounded-lg border border-border/70 bg-background">
        <table className="min-w-full border-collapse text-xs text-foreground">
          <thead className="sticky top-0 bg-muted text-muted-foreground">
            <tr><th className="w-10 border border-border/60 px-1.5 py-1" />{Array.from({ length: cols }, (_, c) => <th key={c} className="border border-border/60 px-2 py-1 font-medium">{columnName(c)}</th>)}</tr>
          </thead>
          <tbody>
            {sheet.rows.map((row, r) => (
              <tr key={r}>
                <th className="border border-border/60 bg-muted/60 px-1.5 py-0.5 text-right font-normal tabular-nums text-muted-foreground">{r + 1}</th>
                {Array.from({ length: cols }, (_, c) => <td key={c} className="max-w-[18rem] truncate border border-border/50 px-2 py-0.5 tabular-nums" title={formatCell(row[c])}>{formatCell(row[c])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {cut && <p className="mt-1 text-center text-[11px] text-scrim-foreground/75">{t('files.ilk_count_satir_cols_sutun', { count: sheet.rows.length, cols, totalRows: sheet.totalRows, totalCols: sheet.totalCols })}</p>}
    </div>
  );
}

export function SheetBody({ loc, entry, onOpen }) {
  const state = useDocument(loc, entry, readWorkbook);
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [loc.path, entry.mtime]);                           // eslint-disable-line react-hooks/exhaustive-deps
  const sheets = state.status === 'ready' ? state.value : [];
  const sheet = sheets[Math.min(active, sheets.length - 1)];
  // Sheet tabs: ←/→ move to (and open) the neighbouring sheet, Home/End the first/last; only the open tab is in the Tab order.
  const onTabKeys = (event) => {
    if (isImeKey(event) || event.altKey || event.ctrlKey || event.metaKey) return;
    const last = sheets.length - 1;
    const at = Math.min(active, last);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? last
      : event.key === 'ArrowRight' ? (at + 1) % sheets.length : event.key === 'ArrowLeft' ? (at - 1 + sheets.length) % sheets.length : -1;
    if (next < 0) return;
    event.preventDefault();
    setActive(next);
    event.currentTarget.querySelectorAll('[role="tab"]')[next]?.focus();
  };
  return (
    <Frame state={state} onOpen={onOpen}>
      {sheet && (
        <div className="flex h-full flex-col gap-1.5">
          {sheets.length > 1 && (
            <div role="tablist" aria-label={t('files.sayfalar')} className="flex gap-1 overflow-x-auto" onKeyDown={onTabKeys}>
              {sheets.map((s, i) => (
                <button key={s.name + i} type="button" role="tab" id={`sheet-tab-${i}`} aria-controls="sheet-panel" aria-selected={i === active}
                  tabIndex={i === active ? 0 : -1} onClick={() => setActive(i)}
                  className={`shrink-0 rounded-md px-2.5 py-1 text-xs cursor-pointer ${i === active ? 'bg-scrim-foreground/20 font-semibold' : 'hover:bg-scrim-foreground/10'}`}>{s.name}</button>
              ))}
            </div>
          )}
          <div id="sheet-panel" role={sheets.length > 1 ? 'tabpanel' : undefined} aria-labelledby={sheets.length > 1 ? `sheet-tab-${Math.min(active, sheets.length - 1)}` : undefined} className="min-h-0 flex-1"><SheetTable sheet={sheet} /></div>
        </div>
      )}
    </Frame>
  );
}

// ── PPTX ───────────────────────────────────────────────────────────────────────────────────────────
export function SlidesBody({ loc, entry, onOpen }) {
  const state = useDocument(loc, entry, readSlides);
  const slides = state.status === 'ready' ? state.value : [];
  return (
    <Frame state={state} onOpen={onOpen}>
      <div className="flex h-full flex-col gap-1.5">
        <p className="text-[11px] text-scrim-foreground/75">{t('files.sunumun_metin_ozeti_slaytlarin')}</p>
        <div className="dex-scroll min-h-0 flex-1 space-y-2 overflow-auto">
          {slides.length === 0 && <p className="text-sm text-scrim-foreground/80">{t('files.bu_sunumda_metin_bulunamadi')}</p>}
          {slides.map((slide) => (
            <section key={slide.number} className="rounded-lg border border-border/70 bg-background p-3 text-foreground">
              <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t('files.slayt_number', { number: slide.number })}</h3>
              {slide.paragraphs.length === 0 ? <p className="text-xs text-muted-foreground">{t('files.metin_yok')}</p> : slide.paragraphs.map((text, i) => <p key={i} className={`text-sm ${i === 0 ? 'font-semibold' : ''}`}>{text}</p>)}
            </section>
          ))}
        </div>
      </div>
    </Frame>
  );
}
