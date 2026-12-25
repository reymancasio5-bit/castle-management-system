import "server-only";
import { createTransport } from "nodemailer";
import { z } from "zod";
import { CastleError } from "../domain";

const unavailable = () => new CastleError(
  "Password email is unavailable. Contact your workspace administrator.", "PASSWORD_EMAIL_UNAVAILABLE", 503,
);

export function createCastleMailer(onUnavailable: () => CastleError, socketTimeout = 8000) {
  const host = process.env.CASTLE_SMTP_HOST?.trim();
  const port = Number(process.env.CASTLE_SMTP_PORT);
  const user = process.env.CASTLE_SMTP_USER?.trim();
  const pass = process.env.CASTLE_SMTP_PASSWORD;
  const from = process.env.CASTLE_SMTP_FROM?.trim();
  // Only the unauthenticated loopback test inbox can receive plaintext SMTP.
  const local = host === "127.0.0.1" && !user && !pass;
  if (!host || !z.hostname().safeParse(host).success || !Number.isInteger(port) || port < 1 || port > 65535 ||
      !from || !z.email().safeParse(from).success || (!local && (!user || !pass?.trim()))) {
    throw onUnavailable();
  }

  const transport = createTransport({
    host, port, secure: port === 465, requireTLS: !local && port !== 465,
    auth: local ? undefined : { user, pass },
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout,
    maxRecipients: 1, disableFileAccess: true, disableUrlAccess: true,
  });

  return { transport, from };
}

export function getPasswordMailer() {
  const { transport, from } = createCastleMailer(unavailable);
  return async (email: string, temporaryPassword: string) => {
    try {
      await transport.sendMail({
        from: { name: "Castle", address: from },
        to: { name: "", address: email },
        subject: "Your temporary Castle password",
        text: [
          "Use this password to sign in to Castle with your workspace email.",
          "",
          "Temporary password: " + temporaryPassword,
          "",
          "It works once and expires in 15 minutes. After signing in, choose a new password.",
          "If you didn't request this, ignore this email. Never share this password with anyone.",
        ].join("\n"),
      });
    } catch {
      // SMTP diagnostics may contain addresses, credentials or message content.
      throw unavailable();
    }
  };
}
