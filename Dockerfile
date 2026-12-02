FROM node:22-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl \
  && rm -rf /var/lib/apt/lists/* \
  && curl -sL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o /usr/local/bin/yt-dlp \
  && chmod +x /usr/local/bin/yt-dlp

WORKDIR /app

COPY package.json ./
COPY gallery.html config.json ./
COPY src ./src

RUN mkdir -p library/media

ENV NODE_ENV=production
EXPOSE 4000

VOLUME ["/app/library"]

CMD ["node", "src/cli.js", "serve"]
