# NodeCG v2 を Node.js 26 で動かすためのイメージ。
# 公式イメージ ghcr.io/nodecg/nodecg:2 は node:22-slim ベースで Node のバージョンを
# 選べないため、同じ構成 (/opt/nodecg に NodeCG を配置) を node:26-slim で作る。
# 参考: https://github.com/nodecg/nodecg/blob/nodecg-v2.8.1/Dockerfile

ARG NODE_VERSION=26

FROM node:${NODE_VERSION}-slim AS base

ENV PUPPETEER_SKIP_DOWNLOAD=true


FROM base AS build

# better-sqlite3 などのネイティブモジュールのビルドに必要
RUN apt-get update && apt-get install -y python3 build-essential

WORKDIR /opt/nodecg

# NodeCG のバージョン (semver range)。既定では 2.x の最新を使う。
ARG NODECG_VERSION=2

# `nodecg setup` と同様に、npm の nodecg パッケージを展開して依存を入れる。
RUN npm pack "nodecg@${NODECG_VERSION}" \
	&& tar -xzf nodecg-*.tgz --strip-components=1 \
	&& rm nodecg-*.tgz \
	&& npm install --omit=dev --no-audit --no-fund


FROM base AS runtime

RUN apt-get update \
	&& apt-get install -y git \
	&& rm -rf /var/lib/apt/lists/*

WORKDIR /opt/nodecg

COPY --from=build /opt/nodecg ./

RUN mkdir -p cfg bundles logs db assets

# Define directories that should be persisted in a volume
VOLUME /opt/nodecg/logs /opt/nodecg/db /opt/nodecg/assets
# Define ports that should be used to communicate
EXPOSE 9090/tcp

CMD ["node", "/opt/nodecg/index.js"]
