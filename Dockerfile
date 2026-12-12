FROM node:22-alpine
WORKDIR /app
COPY package.json server.js store.js ./
COPY public ./public
ENV DATA_DIR=/data PORT=8787 TRUST_PROXY=1
VOLUME /data
EXPOSE 8787
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
