FROM node:24-bookworm-slim

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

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

CMD ["npx", "tsx", "src/server.ts"]
