FROM node:24-trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv libgl1 libglib2.0-0 libxrender1 libxext6 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements-release.txt ./
RUN python3 -m venv /opt/venv && /opt/venv/bin/pip install --no-cache-dir -r requirements-release.txt
COPY deployment/application/install-cad-tools.sh /tmp/install-cad-tools.sh
RUN sh /tmp/install-cad-tools.sh
COPY package.json package-lock.json ./
RUN npm ci && npm cache clean --force
COPY deployment/verification/package*.json deployment/verification/
RUN cd deployment/verification && npm ci --omit=dev && npm cache clean --force
COPY . .
ENV ITC_PYTHON=/opt/venv/bin/python ITC_BOARD_STORE=/tmp/itc-catalog-work ITC_BOARD_SEED_STORE=/app/catalog-seed ITC_RUNTIME_CONFIG=/app/runtime-public.json
ENV ITC_KICAD_CLI=/usr/local/bin/itc-kicad-cli
USER node
CMD ["node","deployment/application/gateway.mjs"]
