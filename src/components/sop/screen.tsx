"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpFromLine, BookOpenText, ChevronDown, ChevronRight, CloudUpload, Download, FileText, FolderOpen,
  LoaderCircle, Maximize2, Minimize2, Search, Trash2, X,
} from "lucide-react";
import { fullPage } from "@/lib/page-access";
import { sopFileInfo, type SopDocument } from "@/lib/sop";
import { useCastle } from "../castle-context";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { deleteDocument, listDocuments, readDocument, uploadDocument } from "./library";
import styles from "./sop.module.css";

const Reader = dynamic(() => import("./reader"), { ssr: false, loading: () => <p className={styles.message}>Opening reader…</p> });
const date = new Intl.DateTimeFormat("en", { month:"short", day:"numeric", year:"numeric" });
function size(bytes: number) {
  return bytes < 1048576 ? Math.ceil(bytes / 1024) + " KB" : (bytes / 1048576).toFixed(1) + " MB";
}

function Preview({ item, demo, onDelete }: { item: SopDocument; demo: boolean; onDelete?: () => void }) {
  const [expanded, expand] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const file = useQuery({
    queryKey:["sop-pdf",demo,item.id], queryFn:() => readDocument(item.id, demo), retry:false, gcTime:0,
  });
  useEffect(() => {
    const element = panel.current!;
    const sync = () => expand(document.fullscreenElement === element);
    element.addEventListener("fullscreenchange", sync);
    return () => element.removeEventListener("fullscreenchange", sync);
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const button = toggle.current!;
    panel.current?.querySelector<HTMLElement>('[role="region"]')?.focus({ preventScroll: true });
    return () => button.focus({ preventScroll: true });
  }, [expanded]);

  function toggleScreen() {
    const element = panel.current!;
    if (expanded) {
      if (document.fullscreenElement === element) void document.exitFullscreen();
      else expand(false);
    } else {
      // Keep the viewport-sized reader when the browser disallows native fullscreen.
      expand(true);
      if (document.fullscreenEnabled) void element.requestFullscreen().catch(() => {});
    }
  }

  function download() {
    if (!file.data) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file.data);
    link.download = item.filename.replace(/\.(pdf|docx)$/i,".pdf");
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  return <article ref={panel} className={styles.preview} data-expanded={expanded} aria-label={item.title}
    onKeyDown={event => {
      if (!expanded) return;
      if (event.key === "Escape") toggleScreen();
      if (event.key === "Tab") {
        const controls = event.currentTarget.querySelectorAll<HTMLElement>("button:enabled, [tabindex='0']");
        const first = controls[0], last = controls[controls.length - 1];
        if (event.target === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    }}>
    <header className={styles.readerTitle}>
      <h2 title={item.title}>{item.title}</h2>
      <p>{item.uploadedBy} · {date.format(new Date(item.createdAt))} · {size(item.size)}</p>
    </header>
    <div className={styles.actions}>
      {!expanded && <button aria-label="Download PDF" title="Download PDF" disabled={!file.data} onClick={download}><Download/></button>}
      {!expanded && onDelete && <button aria-label="Delete SOP" title="Delete SOP" className={styles.delete} onClick={onDelete}><Trash2/></button>}
      <button ref={toggle} aria-label={expanded ? "Exit Full Screen" : "Expand Reader"} title={expanded ? "Exit Full Screen (Esc)" : "Full Screen"}
        disabled={!file.data} onClick={toggleScreen}>{expanded ? <Minimize2/> : <Maximize2/>}</button>
    </div>
    {file.isError ? <p role="alert" className={styles.message}>{file.error.message} <button onClick={() => void file.refetch()}>Retry</button></p> :
      file.data ? <Reader pdf={file.data} expanded={expanded}/> : <p className={styles.message} role="status">Opening document…</p>}
  </article>;
}

function Upload({ demo, close, onAdded }: {demo:boolean; close:()=>void; onAdded:(item:SopDocument)=>void}) {
  const { employee } = useCastle();
  const [file, setFile] = useState<File>();
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const upload = useMutation({
    mutationFn: (selected: File) => uploadDocument(selected, title, demo, employee.name),
    onSuccess: onAdded, gcTime:0,
  });
  function choose(files:FileList | null) {
    setDragging(false);
    upload.reset();
    if (!files?.length) return;
    try {
      if (files.length > 1) throw new Error("Select one file at a time.");
      const info = sopFileInfo(files[0]);
      setFile(files[0]);
      setTitle(info.title);
      setError("");
    } catch (err) {
      setError((err as Error).message);
      setFile(undefined);
    }
  }
  const converting = /\.docx$/i.test(file?.name ?? "");
  return <Dialog open onOpenChange={open => { if (!open && !upload.isPending) close(); }}>
    <DialogContent className={styles.dialog} aria-busy={upload.isPending}>
      <DialogTitle>Upload SOP</DialogTitle>
      <DialogDescription>Choose a PDF or Word (.docx) file up to 10 MB. Castle converts Word files to PDF. Upload a PDF to preserve exact formatting.</DialogDescription>
      <form onSubmit={event => { event.preventDefault(); if (file && !upload.isPending) upload.mutate(file); }}>
        <label className={styles.drop} data-dragging={dragging}
          onDragOver={event => {event.preventDefault();setDragging(true);}} onDragLeave={() => setDragging(false)}
          onDrop={event => {event.preventDefault();if (!upload.isPending) choose(event.dataTransfer.files);}}>
          <input type="file" aria-label="Choose File" disabled={upload.isPending} accept=".docx,.pdf"
            onChange={event => {choose(event.target.files); event.target.value="";}}/>
          {file ? <FileText/> : <CloudUpload/>}
          <strong>{file?.name ?? "Choose a file or drag it here"}</strong>
          <span>{file ? size(file.size) + " · Select another file" : "PDF or DOCX"}</span>
        </label>
        {file && <label className={styles.titleField}>Document Title
          <input required maxLength={180} value={title} onChange={event => setTitle(event.target.value)} disabled={upload.isPending}/>
        </label>}
        {demo && <p>Demo uploads stay in this browser.</p>}
        {(error || upload.error) && <p role="alert">{error || upload.error?.message}</p>}
        <footer>
          <button type="button" onClick={close} disabled={upload.isPending}>Cancel</button>
          <button className={styles.primary} disabled={!file || !title.trim() || upload.isPending}>
            {upload.isPending ? <><LoaderCircle className={styles.spin}/>{converting ? "Converting to PDF…" : "Uploading…"}</> :
              converting ? "Convert & Upload" : "Upload"}
          </button>
        </footer>
      </form>
    </DialogContent>
  </Dialog>;
}

export default function SopScreen({section}:{section?: string}) {
  const { mode, employee, notify } = useCastle();
  const demo = mode === "demo";
  const [search, setSearch] = useState("");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState<SopDocument>();
  const client = useQueryClient();
  const queryKey = ["sop",demo,employee.id,employee.accessRevision];
  const library = useQuery({
    queryKey, queryFn:() => listDocuments(demo, fullPage(employee, "sop")), retry:false, gcTime:0,
  });
  function open(id?: string) {
    setLibraryOpen(false);
    window.location.assign(id ? "#castle/sop/" + id : "#castle/sop");
  }
  const refresh = () => client.invalidateQueries({queryKey});
  const removal = useMutation({
    mutationFn: (id:string) => deleteDocument(id,demo),
    onSuccess:async () => {
      setDeleting(undefined);
      await refresh();
      open();
      notify("Document deleted.");
    },
  });
  const documents = library.data?.documents ?? [];
  const canManage = library.data?.canManage;
  const needle = search.trim().toLocaleLowerCase();
  const visible = documents.filter(item => [item.title,item.filename,item.uploadedBy].some(field => field.toLocaleLowerCase().includes(needle)));
  const selected = visible.find(item => item.id === section) ?? visible[0];
  const uploadButton = canManage && <button className={styles.primary} onClick={() => setUploading(true)}><ArrowUpFromLine/>Upload SOP</button>;
  return <section className={styles.screen} data-ready={!!documents.length}>
    {!documents.length && <header className={styles.heading}>
      <div><h1>Standard Operating Procedures</h1>
        <p>{demo ? "Demo library · Files are saved in this browser." : "Company procedures and reference documents."}</p>
      </div>
      {uploadButton}
    </header>}
    {library.isPending ? <p role="status" className={styles.message}>Loading procedures…</p> :
      library.isError ? <p role="alert" className={styles.message}>{library.error.message} <button onClick={() => void refresh()}>Retry</button></p> :
      !documents.length ? <div className={styles.welcome}>
        <div className={styles.art} aria-hidden><FileText/><FileText/><BookOpenText/></div>
        <h2>Document Library</h2>
        <p>{canManage ? "Add the first procedure to give your team a searchable library of PDFs and Word documents." :
          "Published procedures will appear here when your team adds them."}</p>
        {canManage && <button className={styles.primary} onClick={() => setUploading(true)}><CloudUpload/>Choose a Document</button>}
      </div> :
      <div className={styles.library}>
        <aside className={styles.list} data-open={libraryOpen}>
          <h1>Standard Operating Procedures</h1>
          <div className={styles.libraryBar}>
            <h2><FolderOpen/>Library <span>{documents.length}</span></h2>
            <button className={styles.browse} aria-expanded={libraryOpen} onClick={() => setLibraryOpen(!libraryOpen)}>
              <FolderOpen/>Library ({documents.length})<ChevronDown/>
            </button>
            {uploadButton}
          </div>
          <label className={styles.search}><Search/><input type="search" placeholder="Search procedures" aria-label="Search Procedures"
            value={search} onChange={event => setSearch(event.target.value)}/></label>
          <div className={styles.files}>
            {visible.map(item => <button key={item.id} onClick={() => open(item.id)}
              aria-current={selected?.id === item.id ? "true" : undefined}>
              <span className={styles.fileIcon}><FileText/></span>
              <span><strong>{item.title}</strong>
                <small>{item.source === "docx" ? "Word → PDF" : "PDF"} · {date.format(new Date(item.createdAt))}</small></span>
              <ChevronRight/>
            </button>)}
          </div>
        </aside>
        {selected ? <Preview item={selected} key={selected.id} demo={demo} onDelete={canManage ? () => {
          removal.reset(); setDeleting(selected);
        } : undefined}/> : <div className={styles.welcome}>
          <Search/><h2>No Results</h2><button onClick={() => setSearch("")}><X/>Clear Search</button>
        </div>}
      </div>}
    {uploading && <Upload demo={demo} close={() => setUploading(false)} onAdded={async item => {
      setUploading(false); setSearch(""); await refresh(); open(item.id); notify("Document added to the SOP library.");
    }}/>}
    <Dialog open={!!deleting} onOpenChange={value => {if (!value && !removal.isPending) setDeleting(undefined);}}>
      <DialogContent className={styles.dialog} aria-busy={removal.isPending}>
        <DialogTitle>Delete SOP?</DialogTitle>
        <DialogDescription>“{deleting?.title}” will be permanently removed from the library for everyone.</DialogDescription>
        {removal.error && <p role="alert">{removal.error.message}</p>}
        <footer>
          <button disabled={removal.isPending} onClick={() => setDeleting(undefined)}>Cancel</button>
          <button className={styles.danger} disabled={removal.isPending} onClick={() => deleting && removal.mutate(deleting.id)}>Delete</button>
        </footer>
      </DialogContent>
    </Dialog>
  </section>;
}
