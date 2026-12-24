"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { ChevronLeft, ChevronRight, Minus, Plus, Scan, StretchHorizontal } from "lucide-react";
import "react-pdf/dist/Page/TextLayer.css";
import styles from "./sop.module.css";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
const options = { useSystemFonts: true, maxImageSize: 32_000_000, disableAutoFetch: true };
const message = <p className={styles.message} role="alert">Unable to preview this PDF. Download it to open it in another reader.</p>;

export default function Reader({ pdf, expanded }: { pdf: Blob; expanded: boolean }) {
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [fitWidth, setFitWidth] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [ratios, setRatios] = useState<Record<number, number>>({});
  const [visible, setVisible] = useState(new Set([1]));
  const viewport = useRef<HTMLDivElement>(null);
  const stack = useRef<HTMLDivElement>(null);
  const position = useRef({ index: 0, fraction: 0 });

  useEffect(() => {
    const observer = new ResizeObserver(([{ contentRect }]) => {
      setSize({ width: Math.floor(contentRect.width), height: Math.floor(contentRect.height) });
    });
    observer.observe(viewport.current!);
    return () => observer.disconnect();
  }, []);

  // Keep page-sized placeholders for scrolling. Only nearby pages need canvases and text layers.
  useEffect(() => {
    if (!stack.current || !count) return;
    const observer = new IntersectionObserver(entries => {
      setVisible(previous => {
        const next = new Set(previous);
        for (const entry of entries) {
          const number = Number((entry.target as HTMLElement).dataset.page);
          if (entry.isIntersecting) next.add(number);
          else next.delete(number);
        }
        return next;
      });
    }, { root: viewport.current, rootMargin: "80% 0px" });
    for (const sheet of stack.current.children) observer.observe(sheet);
    return () => observer.disconnect();
  }, [count]);

  useLayoutEffect(() => {
    const { index, fraction } = position.current;
    const sheet = stack.current?.children[index] as HTMLElement | undefined;
    if (sheet && viewport.current) viewport.current.scrollTop = sheet.offsetTop + sheet.offsetHeight * fraction;
  }, [size, ratios, zoom, fitWidth]);

  function trackPage() {
    const box = viewport.current!;
    const sheets = stack.current?.children;
    if (!sheets?.length) return;
    const middle = box.scrollTop + box.clientHeight / 2;
    let low = 0, high = sheets.length - 1;
    if (box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 1) low = high;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if ((sheets[mid] as HTMLElement).offsetTop <= middle) low = mid;
      else high = mid - 1;
    }
    const sheet = sheets[low] as HTMLElement;
    position.current = { index: low, fraction: Math.max(0, box.scrollTop - sheet.offsetTop) / Math.max(1, sheet.offsetHeight) };
    setPage(low + 1);
  }

  function changePage(value: number) {
    const sheet = stack.current?.children[value - 1] as HTMLElement | undefined;
    if (!sheet) return;
    viewport.current?.scrollTo(0, sheet.offsetTop);
    position.current = { index: value - 1, fraction: 0 };
    setPage(value);
  }

  const canFitPage = fitWidth && zoom === 100;
  const fitLabel = canFitPage ? "Fit Page" : "Fit Width";
  return <>
    <div className={styles.toolbar} role="group" aria-label="PDF Controls">
      <button aria-label="Previous Page" disabled={page <= 1} onClick={() => changePage(page - 1)}><ChevronLeft/></button>
      <span aria-live="polite">{page} / {count || "–"}</span>
      <button aria-label="Next Page" disabled={page >= count} onClick={() => changePage(page + 1)}><ChevronRight/></button>
      <i/>
      {!expanded && <>
        <button aria-label="Zoom Out" disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}><Minus/></button>
        <span>{zoom}%</span>
        <button aria-label="Zoom In" disabled={zoom >= 225} onClick={() => setZoom(zoom + 25)}><Plus/></button>
      </>}
      <button aria-label={fitLabel} title={fitLabel} onClick={() => {
        setFitWidth(!canFitPage);
        setZoom(100);
      }}>{canFitPage ? <Scan/> : <StretchHorizontal/>}</button>
    </div>
    <div ref={viewport} className={styles.paper} tabIndex={0} aria-label="PDF Page" role="region"
      onScroll={trackPage} onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === "ArrowRight" && page < count) changePage(page + 1);
        else if (event.key === "ArrowLeft" && page > 1) changePage(page - 1);
        else if (event.key === "+" || event.key === "=") setZoom(Math.min(225, zoom + 25));
        else if (event.key === "-") setZoom(Math.max(50, zoom - 25));
        else return;
        event.preventDefault();
      }}>
      <Document file={pdf} options={options} onLoadSuccess={doc => setCount(doc.numPages)}
        onPassword={submit => submit(null)} error={message} loading="Opening PDF…">
        <div className={styles.stack} ref={stack}>
          {Array.from({ length: count }, (_, index) => {
            const number = index + 1;
            const ratio = ratios[number] ?? ratios[1] ?? 0.75;
            const base = fitWidth ? size.width : Math.min(size.width, size.height * ratio);
            const width = Math.max(1, Math.floor(base * zoom / 100));
            return <div key={number} data-page={number} className={styles.sheet} style={{ width, height: Math.ceil(width / ratio) }}>
              {size.width > 0 && visible.has(number) && <Page pageNumber={number} width={width}
                devicePixelRatio={Math.min(window.devicePixelRatio, 1.5, 4096 / width)}
                onLoadSuccess={sheet => {
                  const actual = sheet.originalWidth / sheet.originalHeight;
                  setRatios(previous => previous[number] === actual ? previous : { ...previous, [number]: actual });
                }}
                renderAnnotationLayer={false} loading="Rendering page…" error={message}/>}
            </div>;
          })}
        </div>
      </Document>
    </div>
  </>;
}
