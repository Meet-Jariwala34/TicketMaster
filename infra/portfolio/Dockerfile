FROM node:22-bookworm-slim AS build
WORKDIR /srv
COPY . .
RUN npm ci --no-audit --no-fund && VITE_PORTFOLIO=1 npm run build:discovery && npm prune --omit=dev --no-audit --no-fund

FROM postgres:17-bookworm
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /srv /srv
WORKDIR /srv
USER postgres
ENTRYPOINT ["node","infra/portfolio/run.js"]
