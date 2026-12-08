FROM node:24-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    APP_MODE=demo \
    APP_ORIGIN=http://localhost:3000

COPY --chown=node:node package.json LICENSE ./
COPY --chown=node:node src/ ./src/
COPY --chown=node:node public/ ./public/
RUN mkdir -p /app/data && chown node:node /app/data

USER node
EXPOSE 3000
VOLUME ["/app/data"]
CMD ["node", "src/server.mjs"]
