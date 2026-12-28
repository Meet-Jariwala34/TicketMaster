FROM node:22-bookworm-slim AS build
WORKDIR /srv
COPY . .
RUN npm ci --no-audit --no-fund && npm run build:discovery && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
WORKDIR /srv
COPY --from=build /srv/ /srv/
RUN mkdir -p /srv/.local-mail && chown node:node /srv/.local-mail
USER node
CMD ["node","apps/api/src/server.js"]
