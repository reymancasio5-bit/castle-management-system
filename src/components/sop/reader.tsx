"use client";

import { useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { ChevronLeft, ChevronRight, Minus, Plus, Scan } from "lucide-react";
import "react-pdf/dist/Page/TextLayer.css";
import styles from "./sop.module.css";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
const options = { useSystemFonts: true, maxImageSize: 32_000_000, disableAutoFetch: true };
const message = <p className={styles.message} role="alert">Unable to preview this PDF. Download it to open it in another reader.</p>;

export default function Reader({ pdf }: { pdf: Blob }) {
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [width, setWidth] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(viewport.current!);
    return () => observer.disconnect();
  }, []);
  function changePage(value: number) {
    viewport.current?.scrollTo(0, 0);
    setPage(value);
  }
  return <>
    <div className={styles.toolbar} role="group" aria-label="PDF Controls">
      <button aria-label="Previous Page" disabled={page <= 1} onClick={() => changePage(page - 1)}><ChevronLeft/></button>
      <span aria-live="polite">{page} / {count || "–"}</span>
      <button aria-label="Next Page" disabled={page >= count} onClick={() => changePage(page + 1)}><ChevronRight/></button>
      <i/>
      <button aria-label="Zoom Out" disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}><Minus/></button>
      <span>{zoom}%</span>
      <button aria-label="Zoom In" disabled={zoom >= 225} onClick={() => setZoom(zoom + 25)}><Plus/></button>
      <button aria-label="Fit Width" title="Fit Width" onClick={() => setZoom(100)}><Scan/></button>
    </div>
    <div ref={viewport} className={styles.paper} tabIndex={0} aria-label="PDF Page" role="region">
      <Document file={pdf} options={options} onLoadSuccess={doc => setCount(doc.numPages)}
        onPassword={submit => submit(null)} error={message} loading="Opening PDF…">
        {width > 0 && <Page pageNumber={page} width={Math.max(120, Math.min(width, 1120)) * zoom / 100}
          devicePixelRatio={Math.min(window.devicePixelRatio, 1.5)} renderAnnotationLayer={false}
          loading="Rendering page…" error={message}/>}
      </Document>
    </div>
  </>;
}
