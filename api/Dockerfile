# DonLoft API. Build from the api/ folder: docker build -t donloft-api api
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
ENV NODE_ENV=production PORT=8787
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY migrations ./migrations
# Default local storage folder, owned by the service user so a named volume inherits it.
RUN mkdir -p /data/objects && chown node:node /data/objects
USER node
EXPOSE 8787
CMD ["node", "dist/main.js"]
