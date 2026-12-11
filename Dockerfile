# Open Market on one container. Needs a wildcard domain; see DEPLOY.md.
FROM node:20-slim
WORKDIR /app
COPY . .
ENV OPEN_MARKET_DATA_DIR=/data
VOLUME /data
# OPEN_MARKET_DOMAIN and OPEN_MARKET_SCHEME are set on the host (for example OPEN_MARKET_DOMAIN=openmarket.example.com OPEN_MARKET_SCHEME=https).
CMD ["sh", "-c", "node tools/build.mjs && node tools/serve-all.mjs"]
