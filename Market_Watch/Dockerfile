# ---- build ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY . .
# Frontend settings are baked in at build time.
ARG VITE_REFRESH_INTERVAL_MS=15000
ENV VITE_REFRESH_INTERVAL_MS=$VITE_REFRESH_INTERVAL_MS
RUN npm run build

# ---- runtime: one container serves the API and the built frontend ----
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8787
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev --workspace server --include-workspace-root=false
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist
USER node
EXPOSE 8787
CMD ["node", "server/dist/index.js"]
