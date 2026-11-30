# Build fora da VPS (GitHub Actions). Imagem final: Node servindo dist/ e api/.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Variaveis VITE_ entram no bundle do navegador (sao publicas por natureza).
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_SUPABASE_PUBLISHABLE_KEY
ARG VITE_SUPABASE_SCHEMA
ARG VITE_MASTER_SETUP_KEY
ENV NAPI_RS_FORCE_WASI=1
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000
# So a dependencia que a api/ usa; o frontend ja sai compilado em dist/.
RUN echo '{"type":"module","private":true}' > package.json && npm install --no-audit --no-fund @supabase/supabase-js@2.108.1 && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY api ./api
COPY server.mjs ./
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "server.mjs"]
