FROM oven/bun:1.3.14 AS deps

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM node:24-bookworm-slim

WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY tsconfig.json ./
COPY src ./src
COPY web ./web
COPY data ./data

ENV NODE_ENV=production
ENV PORT=8790
# 部署在反向代理子路径时设置；根路径部署留空
ENV BASE_PATH=/demos/claimagent

ENV HOST=0.0.0.0
EXPOSE 8790

CMD ["node", "--import", "tsx", "src/server.ts"]
