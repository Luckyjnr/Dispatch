FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && corepack prepare pnpm@11.9.0 --activate
WORKDIR /app

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY web/package.json ./web/package.json
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY shared ./shared
RUN pnpm build:server

FROM base AS production-dependencies
COPY --from=build /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./
COPY --from=build /app/web/package.json ./web/package.json
RUN pnpm --filter dispatch --fail-if-no-match install --prod --frozen-lockfile --ignore-scripts

FROM base AS runtime
ARG DISPATCH_VERSION=
ENV DISPATCH_VERSION=$DISPATCH_VERSION
ENV NODE_ENV=production
ENV COREPACK_HOME=/opt/corepack
COPY --from=base --chown=node:node /root/.cache/node/corepack /opt/corepack
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node drizzle ./dist/drizzle
COPY --chown=node:node data/public-evaluations ./data/public-evaluations
COPY --chown=node:node --chmod=755 docker/backend-entrypoint.sh /app/docker/backend-entrypoint.sh
ENTRYPOINT ["/app/docker/backend-entrypoint.sh"]
USER node
EXPOSE 4000
CMD ["node", "dist/src/api/server.js"]
