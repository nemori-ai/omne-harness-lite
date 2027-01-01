# Where an agent of another vendor writes an extension: a shell, git, Node.js and Codex, and no file of omne.
FROM node:24-slim
# A mirror of Debian for where deb.debian.org is slow; the packages are checked against the same signatures.
ARG DEBIAN=http://deb.debian.org
RUN sed -i "s|http://deb.debian.org|${DEBIAN}|" /etc/apt/sources.list.d/debian.sources && apt-get update && apt-get install -y --no-install-recommends git python3 curl ca-certificates ripgrep && rm -rf /var/lib/apt/lists/*
ARG CODEX
RUN npm install -g @openai/codex@${CODEX} && npm cache clean --force
COPY omne.mjs /usr/local/bin/omne
COPY machine.mjs /usr/local/lib/machine.mjs
RUN chmod 755 /usr/local/bin/omne
