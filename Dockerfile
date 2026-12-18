# GAMRIX realtime backend. Build from the repository root:  docker build -t gamrix-server .
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080
# dependencies first (cached layer), installed strictly from package-lock.json
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server.js ./
EXPOSE 8080
USER node
CMD ["node", "server.js"]
