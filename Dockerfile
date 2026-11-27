FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY runtime ./runtime
ENV DT2_RUNTIME_DIR=/app/runtime \
    NODE_ENV=production
EXPOSE 8650
CMD ["node", "src/server.js", "8650"]
