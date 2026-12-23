FROM node:22-bookworm-slim AS build
WORKDIR /workspace
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY server ./server
COPY shared ./shared
COPY web ./web
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
WORKDIR /workspace
COPY --from=build /workspace/package.json ./
COPY --from=build /workspace/node_modules ./node_modules
COPY --from=build /workspace/server ./server
COPY --from=build /workspace/shared ./shared
COPY --from=build /workspace/web/dist ./web/dist
ENV HOST=0.0.0.0 PORT=5678 XIAOYU_HOME=/workspace/state
RUN mkdir -p /workspace/state && chown node:node /workspace/state
USER node
EXPOSE 5678
HEALTHCHECK --interval=30s --timeout=5s CMD ["node","-e","fetch('http://127.0.0.1:5678/api/access').then(r=>process.exit(r.ok?0:1))"]
CMD ["node","server/index.js"]
