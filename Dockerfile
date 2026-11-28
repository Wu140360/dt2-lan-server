FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY tools ./tools
COPY src ./src
COPY public ./public
COPY runtime ./runtime
# runtime/server.js is generated from runtime/parts/*.js; rebuild so the image always
# matches the parts that were copied in.
RUN node tools/build-runtime.js
ENV DT2_RUNTIME_DIR=/app/runtime \
    NODE_ENV=production
EXPOSE 8650
CMD ["node", "src/server.js", "8650"]
