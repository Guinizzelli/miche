FROM node:22-bookworm-slim AS app

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
    chromium \
    libreoffice-writer \
    postgresql-client \
    python3 \
    python3-pip \
    python3-venv \
    bash \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY backend/package.json backend/package-lock.json ./
RUN npm ci

COPY backend/ ./
RUN npm run build \
  && npm prune --omit=dev \
  && npm cache clean --force

RUN python3 -m venv /opt/mike-python \
  && /opt/mike-python/bin/pip install --no-cache-dir \
    pipelex==0.29.0 \
    docwow==1.0.2

ENV NODE_ENV=production \
    DOCWOW_PYTHON_PATH=/opt/mike-python/bin/python \
    PIPELEX_CLI_PATH=/opt/mike-python/bin/pipelex \
    PIPELEX_CANVAS_POC_DIR=/tmp \
    CHROME_PATH=/usr/bin/chromium \
    PORT=3001

EXPOSE 3001
CMD ["node", "dist/index.js"]

FROM app AS vercel-api
ENV API_PATH_PREFIX=/api \
    PORT=80
EXPOSE 80
CMD ["bash", "/app/scripts/hosted-start.sh"]
