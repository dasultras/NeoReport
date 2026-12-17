FROM node:24.13.1-bookworm-slim AS build
WORKDIR /aca
ADD https://codeload.github.com/Alfresco/alfresco-content-app/tar.gz/dda5fe8510322279074a55d942af6585a6e80b91 /tmp/aca.tar.gz
RUN tar -xzf /tmp/aca.tar.gz --strip-components=1 && corepack enable pnpm
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY target.ts neoreport.ts app/src/app/
RUN sed -i "1i import { neoReport } from './neoreport';" app/src/app/extensions.module.ts && \
    sed -i '/\.\.\.provideAosExtension(),/a\    ...neoReport,' app/src/app/extensions.module.ts
RUN NX_DAEMON=false NODE_OPTIONS=--max-old-space-size=6144 pnpm exec nx build content-ce --configuration=release --excludeTaskDependencies --sourceMap=false

COPY configure.mjs .
RUN node configure.mjs

FROM nginxinc/nginx-unprivileged:1-alpine
COPY --from=build /aca/dist/content-ce/ /usr/share/nginx/html/
COPY --from=build /aca/neoreport.plugin.json /usr/share/nginx/html/assets/plugins/
COPY --from=build /aca/app.config.json.template /etc/nginx/templates/
ENV NGINX_ENVSUBST_OUTPUT_DIR=/usr/share/nginx/html
USER root
RUN chown 101 /usr/share/nginx/html /usr/share/nginx/html/app.config.json
USER 101
