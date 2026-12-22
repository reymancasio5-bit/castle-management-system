import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

// Git for Windows includes OpenSSL. Both PEMs stay in memory, including
// when the project is in a directory synced by OneDrive.
export function createIdentity(name) {
  const bundled = join(process.env.ProgramFiles ?? "", "Git", "usr", "bin", "openssl.exe");
  const openssl = process.platform === "win32" && existsSync(bundled) ? bundled : "openssl";
  const pem = execFileSync(openssl, [
    "req", "-new", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1",
    "-noenc", "-keyout", "-", "-out", "-", "-days", "7", "-subj", "/CN=" + name,
    "-addext", "subjectAltName=DNS:" + name,
  ], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).replaceAll("\r\n", "\n");
  const split = pem.indexOf("-----BEGIN CERTIFICATE-----");
  if (split < 1 || !pem.startsWith("-----BEGIN PRIVATE KEY-----")) throw new Error("OpenSSL failed to create a tunnel identity.");
  return { key: pem.slice(0, split), cert: pem.slice(split) };
}
