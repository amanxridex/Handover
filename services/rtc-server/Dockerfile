FROM node:22-bookworm-slim
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends python3 build-essential wget && rm -rf /var/lib/apt/lists/*

COPY services/rtc-server/package.json ./services/rtc-server/package.json
RUN cd services/rtc-server && npm install --omit=dev

COPY packages ./packages
COPY api ./api
COPY services ./services

WORKDIR /app/services/rtc-server
EXPOSE 4000
CMD ["node", "server.js"]
