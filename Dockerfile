FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && corepack prepare pnpm@11.9.0 --activate
WORKDIR /app

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY web/package.json ./web/package.json
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY src ./src
COPY shared ./shared
RUN pnpm exec tsc --ignoreConfig --rootDir . --outDir dist --strict --noUncheckedIndexedAccess --noImplicitOverride --module NodeNext --moduleResolution NodeNext --target ES2023 --skipLibCheck src/api/server.ts src/worker/index.ts src/db/migrate.ts src/db/seed.ts
# The runtime scripts use compiled JavaScript, not development-only tsx.
RUN node --input-type=module -e 'import fs from "node:fs"; const p=JSON.parse(fs.readFileSync("package.json","utf8")); p.scripts["db:migrate"]="node dist/src/db/migrate.js"; p.scripts["db:seed"]="node dist/src/db/seed.js"; fs.writeFileSync("package.json",JSON.stringify(p));'

FROM base AS production-dependencies
COPY --from=build /app/package.json /app/pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile --ignore-scripts

FROM base AS runtime
ENV NODE_ENV=production
ENV COREPACK_HOME=/opt/corepack
COPY --from=base --chown=node:node /root/.cache/node/corepack /opt/corepack
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node drizzle ./dist/drizzle
COPY --chown=node:node --chmod=755 docker/backend-entrypoint.sh /app/docker/backend-entrypoint.sh
ENTRYPOINT ["/app/docker/backend-entrypoint.sh"]
USER node
EXPOSE 4000
CMD ["node", "dist/src/api/server.js"]
