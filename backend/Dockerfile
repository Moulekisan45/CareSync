FROM node:22-bookworm-slim AS dependencies
ENV SCARF_ANALYTICS=false
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=5000 CARESYNC_DB_PATH=/data/caresync.db
WORKDIR /app
RUN mkdir -p /data && chown node:node /data
COPY --from=dependencies --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json server.js ./
COPY --chown=node:node config/ ./config/
COPY --chown=node:node db/ ./db/
COPY --chown=node:node middleware/ ./middleware/
COPY --chown=node:node providers/ ./providers/
COPY --chown=node:node routes/ ./routes/
COPY --chown=node:node services/ ./services/
COPY --chown=node:node utils/ ./utils/
COPY --chown=node:node docs/ ./docs/
USER node
EXPOSE 5000
CMD ["node", "server.js"]
