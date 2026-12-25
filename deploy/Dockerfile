# server.cjs hasil `npm run build` sudah memuat semua paketnya, jadi tidak ada npm install di server.
FROM node:24-alpine
RUN mkdir /data && chown node:node /data
COPY server.cjs /app/server.cjs
USER node
CMD ["node", "/app/server.cjs"]
