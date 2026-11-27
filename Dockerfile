FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY client ./client
COPY public ./public
ENV DT2_GAME_DIR=/game \
    NODE_ENV=production
EXPOSE 8650
CMD ["node", "src/server.js", "8650"]
