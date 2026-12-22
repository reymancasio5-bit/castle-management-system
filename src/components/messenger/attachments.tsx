"use client";

import Image from "next/image";
import { useCallback, useState } from "react";
import { Download, FileText, X } from "lucide-react";
import type { ChatFile } from "@/lib/messenger";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import styles from "./attachments.module.css";

const photos = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const url = (file: ChatFile) => "/api/messenger/files?id=" + encodeURIComponent(file.id);
const size = (bytes: number) => bytes < 1024 ? bytes + " B"
  : bytes < 1024 ** 2 ? Math.ceil(bytes / 1024) + " KB" : (bytes / 1024 ** 2).toFixed(1) + " MB";

function LocalPhoto({ file }: { file: File }) {
  const thumbnail = useCallback((node: HTMLSpanElement | null) => {
    if (!node) return;
    const objectUrl = URL.createObjectURL(file);
    node.style.backgroundImage = "url(" + objectUrl + ")";
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  return <span ref={thumbnail} className={styles.thumbnail} aria-hidden="true"/>;
}

export function PendingFiles({ files, remove, disabled }: {
  files: File[]; remove: (index: number) => void; disabled: boolean;
}) {
  return <ul className={styles.pending} aria-label="Attachments to send">
    {files.map((file, index) => <li key={index + file.name}>
      {photos.has(file.type) ? <LocalPhoto file={file}/> : <FileText size={19}/>}
      <span className={styles.name} title={file.name}><strong>{file.name}</strong><small>{size(file.size)}</small></span>
      <button type="button" disabled={disabled} aria-label={"Remove " + file.name}
        onClick={() => remove(index)}><X size={15}/></button>
    </li>)}
  </ul>;
}

function FileLink({ file }: { file: ChatFile }) {
  return <a className={styles.download} href={url(file)} download={file.name}
    aria-label={"Download " + file.name} title={"Download " + file.name}>
    <FileText size={20}/>
    <span className={styles.name}><strong>{file.name}</strong><small>{size(file.size)}</small></span>
    <Download size={17}/>
  </a>;
}

function Photo({ file }: { file: ChatFile }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  if (failed) return <FileLink file={file}/>;
  // The browser sends its session cookie directly to the protected file route.
  const src = url(file) + "&inline=1";
  return <>
    <button type="button" className={styles.photo} aria-label={"Preview " + file.name}
      title={file.name} onClick={() => setOpen(true)}>
      <Image unoptimized fill src={src} alt={file.name} onError={() => setFailed(true)}/>
    </button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className={styles.preview}>
        <DialogTitle>{file.name}</DialogTitle>
        <DialogDescription className="sr-only">Photo preview, {size(file.size)}</DialogDescription>
        <div><Image unoptimized fill src={src} alt={file.name}/></div>
        <FileLink file={file}/>
      </DialogContent>
    </Dialog>
  </>;
}

export function MessageFiles({ files }: { files: ChatFile[] }) {
  const images = files.filter(file => photos.has(file.mime));
  const docs = files.filter(file => !photos.has(file.mime));
  return <div className={styles.files}>
    {!!images.length && <div className={styles.images}>{images.map(file => <Photo key={file.id} file={file}/>)}</div>}
    {docs.map(file => <FileLink key={file.id} file={file}/>)}
  </div>;
}
