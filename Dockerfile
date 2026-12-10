FROM oven/bun:1.4.5-slim AS base
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
COPY packages/shared/package.json ./packages/shared/

FROM base AS build
RUN bun install --frozen-lockfile
COPY tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages
RUN bun run build

FROM base
RUN bun install --frozen-lockfile --production
COPY LICENSE ./
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
COPY --from=build /app/apps/web/dist ./apps/web/dist
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000
USER bun
EXPOSE 3000
CMD ["bun", "apps/api/src/index.ts"]
