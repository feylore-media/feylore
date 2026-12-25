FROM node:26-bookworm-slim AS base
WORKDIR /app
RUN npm install --global pnpm@11.24.0

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig*.json vite.config.ts ./
COPY src ./src
RUN pnpm build

FROM base AS production-dependencies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile

FROM base AS archive-reader
RUN apt-get update && apt-get install -y --no-install-recommends xz-utils \
    && rm -rf /var/lib/apt/lists/*
COPY scripts/install-archive-reader.mjs ./scripts/install-archive-reader.mjs
RUN node scripts/install-archive-reader.mjs /opt/archive-reader

FROM postgres:16-bookworm AS postgres-tools
RUN mkdir -p /opt/feylore-postgres/bin /opt/feylore-postgres/lib \
    && cp /usr/lib/postgresql/16/bin/pg_dump /usr/lib/postgresql/16/bin/pg_restore /opt/feylore-postgres/bin/ \
    && find /usr/lib -name libpq.so.5 -exec cp -L '{}' /opt/feylore-postgres/lib/libpq.so.5 \;

FROM node:26-bookworm-slim AS runtime
ARG VERSION=development
ARG REVISION=unknown
ARG BUILD_DATE=unknown
ARG CHANNEL=development
LABEL org.opencontainers.image.title="Feylore" \
      org.opencontainers.image.source="https://github.com/feylore-media/feylore" \
      org.opencontainers.image.version=$VERSION \
      org.opencontainers.image.revision=$REVISION \
      org.opencontainers.image.created=$BUILD_DATE
ENV NODE_ENV=production STORAGE_ROOT=/data/storage INGEST_ROOT=/ingest \
    LIBRARY_BOOKS_ROOT=/libraries/books LIBRARY_AUDIOBOOKS_ROOT=/libraries/audiobooks LIBRARY_MUSIC_ROOT=/libraries/music \
    FEYLORE_VERSION=$VERSION FEYLORE_COMMIT=$REVISION FEYLORE_BUILD_DATE=$BUILD_DATE FEYLORE_CHANNEL=$CHANNEL FEYLORE_INSTALLATION_TYPE=docker
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg tini ca-certificates util-linux libpq5 liblz4-1 libzstd1 \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /data/storage /ingest /libraries/books /libraries/audiobooks /libraries/podcasts /libraries/music /libraries/movies /libraries/tv /libraries/ttrpg \
    && chown -R node:node /data /ingest /libraries
COPY --from=postgres-tools /opt/feylore-postgres /opt/feylore-postgres
ENV PATH="/opt/feylore-postgres/bin:${PATH}" LD_LIBRARY_PATH="/opt/feylore-postgres/lib"
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/src/server/modules/media-processing/conversion/foliate/LICENSE ./licenses/foliate-js.LICENSE
COPY package.json ./package.json
COPY assets ./assets
COPY drizzle ./drizzle
COPY resources/archive-reader ./resources/archive-reader
COPY --from=archive-reader /opt/archive-reader/7zz /usr/local/bin/7zz
COPY --from=archive-reader /opt/archive-reader /usr/share/feylore/7zip
COPY scripts/check-archive-reader.mjs ./scripts/check-archive-reader.mjs
RUN node scripts/check-archive-reader.mjs
COPY scripts/check-publication-tools.mjs ./scripts/check-publication-tools.mjs
RUN node scripts/check-publication-tools.mjs
RUN pg_dump --version && pg_restore --version
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=150s --retries=3 CMD node -e "Promise.all([3000,3001].map(p=>fetch('http://127.0.0.1:'+p+'/health/ready'))).then(r=>process.exit(r.every(x=>x.ok)?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/server/server/supervisor.js"]

# Acceptance target shares the exact runtime tools and Linux native dependencies.
# Development/test source is never copied to the production target.
FROM runtime AS conversion-validation
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build /app/src ./src
COPY --from=build /app/tsconfig*.json ./
COPY tests ./tests
COPY vitest*.ts ./
CMD ["node", "node_modules/vitest/vitest.mjs", "run", "--config", "vitest.integration.config.ts", "tests/ingestion-conversion.test.ts"]

FROM node:26-bookworm-slim AS storyteller-dependencies
WORKDIR /opt/storyteller
COPY processors/storyteller/package*.json ./
RUN ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci --omit=dev --no-audit --no-fund \
    && npm cache clean --force
FROM runtime AS storyteller-processor
WORKDIR /opt/storyteller
COPY --from=storyteller-dependencies /opt/storyteller ./
COPY processors/storyteller/align.mjs processors/storyteller/emit.mjs processors/storyteller/endpoint.mjs ./
RUN node --input-type=module -e "import {emit, markup, ctcAlign} from '@storyteller/align'; if (![emit, markup, ctcAlign].every(fn => typeof fn === 'function')) process.exit(1)"
WORKDIR /app

FROM conversion-validation AS alignment-validation
COPY --from=storyteller-processor /opt/storyteller /opt/storyteller
CMD ["node", "node_modules/vitest/vitest.mjs", "run", "tests/acceptance/storyteller.test.ts"]

FROM runtime AS production
