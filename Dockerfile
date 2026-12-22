FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN --mount=type=secret,id=npm_ca if [ -f /run/secrets/npm_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/npm_ca; fi && npm ci --no-audit
COPY . .
RUN npm run typecheck && npm run build && npm prune --omit=dev --no-audit && mkdir -p /release/web /release/scripts && mv node_modules package.json migrations server trivia /release/ && mv web/dist /release/web/ && cp scripts/backup.ts /release/scripts/

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data
RUN mkdir /data && chown node:node /data
COPY --from=build --chown=node:node /release/ ./
USER node
CMD ["node","server/main.ts"]
