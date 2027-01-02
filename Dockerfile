FROM oven/bun:1.5.0-slim AS base
WORKDIR /app

FROM base AS deps
COPY package.json bun.lock ./
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
COPY packages/adapter-alfresco/package.json ./packages/adapter-alfresco/
COPY packages/adapter-dvelop/package.json ./packages/adapter-dvelop/
COPY packages/adapter-paperless/package.json ./packages/adapter-paperless/
COPY packages/shared/package.json ./packages/shared/

FROM deps AS build
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile
COPY tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages
RUN bun run build

FROM base AS typst
ARG TARGETARCH
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl xz-utils \
    && case "$TARGETARCH" in \
        amd64) arch=x86_64 sha=a6044cbad2a954deb921167e257e120ac0a16b20339ec01121194ff9d394996d ;; \
        arm64) arch=aarch64 sha=491b101aa40a3a7ea82a3f8a6232cabb4e6a7e233810082e5ac812d43fdcd47a ;; \
    esac \
    && curl -fsSL -o /tmp/typst.tar.xz "https://github.com/typst/typst/releases/download/v0.14.2/typst-$arch-unknown-linux-musl.tar.xz" \
    && echo "$sha  /tmp/typst.tar.xz" | sha256sum -c - \
    && tar -xJf /tmp/typst.tar.xz -C /usr/local/bin --strip-components=1 "typst-$arch-unknown-linux-musl/typst"

FROM base
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git openssh-client poppler-utils \
    && rm -rf /var/lib/apt/lists/*
COPY --from=typst /usr/local/bin/typst /usr/local/bin/typst
COPY --from=deps /app/ ./
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile --production
COPY LICENSE ./
COPY packages/adapter-alfresco ./packages/adapter-alfresco
COPY packages/adapter-dvelop ./packages/adapter-dvelop
COPY packages/adapter-paperless ./packages/adapter-paperless
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
COPY --from=build /app/apps/web/dist ./apps/web/dist
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    PDF_STORAGE_DIR=/var/lib/neoreport/pdfs
# WHY: a fresh volume copies this directory's owner, so the non-root app can write generated PDFs
RUN install -d -m 0700 -o bun -g bun "$PDF_STORAGE_DIR"
VOLUME ["${PDF_STORAGE_DIR}"]
USER bun
EXPOSE 3000
CMD ["bun", "apps/api/src/index.ts"]
