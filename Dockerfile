# Imagen de producción de Mi Consultor Jurídico (Fase 7).
# Construir:  docker build -t mi-consultor-juridico .
# Ejecutar:   docker run --env-file .env -p 3000:3000 -v mcj-datos:/data mi-consultor-juridico
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data \
    DB_FILE=/data/mcj.sqlite \
    STORAGE_DIR=/data/files \
    BACKUP_DIR=/data/backups

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.js ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts

# Usuario sin privilegios y carpeta de datos persistente.
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--no-warnings", "server.js"]
