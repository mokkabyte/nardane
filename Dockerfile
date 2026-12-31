FROM node:24-alpine
LABEL org.opencontainers.image.title="Nardane" \
      org.opencontainers.image.description="A family tree for the whole family, on your own server" \
      org.opencontainers.image.source="https://github.com/mokkabyte/nardane" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"
WORKDIR /app
COPY package.json server.mjs LICENSE ./
COPY lib ./lib
COPY public ./public
# The app runs as the unprivileged user "node" (1000:1000). A named volume takes over this folder with its owner;
# a bind-mounted folder must belong to 1000:1000 (chown -R 1000:1000 <folder>).
RUN mkdir /data && chown node:node /data
ENV HOST=0.0.0.0 \
    PORT=5195 \
    FT_DATA=/data \
    NODE_ENV=production
USER node
VOLUME /data
EXPOSE 5195
# Asked from inside the container, so the answer includes the database check; 503 = database damaged
HEALTHCHECK --interval=60s --timeout=10s --start-period=30s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-5195}/api/health" | grep -q '"ok":true' || exit 1
# SIGTERM (docker stop) shuts down cleanly: waits for a running backup, closes the database
CMD ["node", "--disable-warning=ExperimentalWarning", "server.mjs"]
