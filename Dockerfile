FROM oven/bun:1-slim

WORKDIR /app

# 依存関係インストール（本番依存のみ・ロックファイル固定）
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production && rm -rf /root/.bun/install/cache

# アプリ本体・マイグレーション・デフォルトアイコンを配置
COPY tsconfig.json ./
COPY drizzle ./drizzle
COPY src ./src
COPY STORAGE/icon/default.png ./defaults/default-icon.png
COPY STORAGE/icon/default.png ./STORAGE/icon/default.png

# 本番用バンドルをビルド（package.json の build-bun-js を使用 → ./dist/server-bun.js）
# RUN bun run build-linux
RUN bun run build-bun-js

# DB・ストレージ用ディレクトリ作成（SQLite WALファイルも同ディレクトリに生成されるためディレクトリ単位で永続化）
RUN mkdir -p /app/data /app/STORAGE/icon

ENV NODE_ENV=production
ENV DATABASE_URL=file:/app/data/giracle.db

VOLUME ["/app/data", "/app/STORAGE"]

EXPOSE 3000

# 起動時にディレクトリ/デフォルトアイコン補完 → マイグレーション適用 → ビルド済みサーバー起動（シードはinit.tsで自動実行）
CMD set -e; \
    mkdir -p "$(dirname "${DATABASE_URL#file:}")" /app/STORAGE/icon; \
    if [ ! -f /app/STORAGE/icon/default.png ]; then \
      cp /app/defaults/default-icon.png /app/STORAGE/icon/default.png; \
    fi; \
    bun run db:migrate; \
    exec bun ./dist/server-bun.js
