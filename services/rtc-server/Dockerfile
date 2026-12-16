FROM node:22-bookworm-slim AS web-builder
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.js ./
COPY public ./public
COPY src ./src
ARG VITE_AWS_ONLY=true
ARG VITE_RTC_API_URL=https://rtc.playstax.xyz
ARG VITE_RTC_WS_URL=wss://rtc.playstax.xyz/ws
ENV VITE_AWS_ONLY=${VITE_AWS_ONLY}
ENV VITE_RTC_API_URL=${VITE_RTC_API_URL}
ENV VITE_RTC_WS_URL=${VITE_RTC_WS_URL}
ENV NODE_OPTIONS=--max-old-space-size=512
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends python3 build-essential wget && rm -rf /var/lib/apt/lists/*

COPY services/rtc-server/package.json ./package.json
RUN npm install --omit=dev

COPY packages ./packages
COPY api ./api
COPY services ./services
COPY --from=web-builder /build/dist ./dist
RUN mkdir -p /app/uploads/overs

WORKDIR /app/services/rtc-server
EXPOSE 4000
CMD ["node", "server.js"]
