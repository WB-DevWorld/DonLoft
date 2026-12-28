# DonLoft API. Build from the api/ folder: docker build -t donloft-api api
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund && npm cache clean --force
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY migrations ./migrations
COPY build-id.sh ./
RUN npm run build && npm prune --omit=dev && sh build-id.sh src migrations package-lock.json > dist/build-id

FROM node:24-slim
# Clip, audio and page makers (src/makers.ts). Build with --build-arg MEDIA_TOOLS=0 to leave them
# out: those files then keep only their original. Early, so the layer is reused between builds.
ARG MEDIA_TOOLS=1
RUN if [ "$MEDIA_TOOLS" = "1" ]; then apt-get update && apt-get install -y --no-install-recommends ffmpeg poppler-utils \
    && rm -rf /var/lib/apt/lists/*; fi
ENV NODE_ENV=production PORT=8787
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY migrations ./migrations
# Default local storage folder, owned by the service user so a named volume inherits it.
# The other is where the document service puts its socket (deploy/documents.yml).
RUN mkdir -p /data/objects /run/documents && chown node:node /data/objects /run/documents
USER node
EXPOSE 8787
CMD ["node", "dist/main.js"]
