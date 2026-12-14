FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
RUN apt-get update && apt-get install -y python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/messenger-crypto ./packages/messenger-crypto
COPY apps/server ./apps/server
RUN pnpm install --filter @chat2chat/messenger-crypto --filter @chat2chat/server --frozen-lockfile=false
RUN pnpm --filter @chat2chat/messenger-crypto build

FROM node:22-bookworm-slim
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
RUN apt-get update && apt-get install -y python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY --from=build /app /app
ENV PORT=8787 HOST=0.0.0.0 DATABASE_PATH=/data/chat2chat.sqlite
EXPOSE 8787
CMD ["pnpm", "--filter", "@chat2chat/server", "start"]
