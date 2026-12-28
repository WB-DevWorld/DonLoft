# DonLoft's closed document service (docs/document-previews.md).
FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui poppler-utils \
      fonts-liberation fonts-dejavu-core fonts-crosextra-carlito fonts-crosextra-caladea fonts-noto-core \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY server.mjs ./
# The folder both containers see. The API's image makes the same one, whichever starts first.
RUN mkdir -p /run/documents && chown node:node /run/documents
USER node
CMD ["node", "server.mjs"]
