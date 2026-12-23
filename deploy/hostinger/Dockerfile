FROM node:24-bookworm-slim AS build
WORKDIR /opt/castle
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund
COPY next.config.ts postcss.config.mjs tsconfig.json ./
COPY public ./public
COPY src ./src
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim
WORKDIR /opt/castle
ENV NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production CASTLE_DATA_MODE=postgres

COPY --from=build /opt/castle/node_modules ./node_modules
COPY --from=build --chown=node:node /opt/castle/.next ./.next
COPY public ./public
COPY package.json next.config.ts ./
COPY scripts/migrate.mjs ./scripts/migrate.mjs
COPY db/migrations ./db/migrations

USER node
EXPOSE 3000
# A signed-out request only returns this code after the database confirms an account exists.
HEALTHCHECK --interval=60s --timeout=10s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/workspace',{signal:AbortSignal.timeout(8000),redirect:'error'}).then(async r=>{if(r.status!==401||(await r.json()).error?.code!=='SIGN_IN_REQUIRED')process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
