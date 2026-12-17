#!/bin/bash
# Liga o Nexo (Mac e Linux): servidor na porta 1201 e tela na 3000, a partir do build.
# Roda escondido e anota tudo em backend/logs/. Pode ser chamado várias vezes:
# o que já estiver ligado não liga de novo. No fim abre o navegador.
#
# Ver os logs ao vivo:  tail -f backend/logs/servidor.log
# Desligar:             scripts/iniciar/nexo-parar.sh

PROJETO="$(cd "$(dirname "$0")/../.." && pwd)"
LOGS="$PROJETO/backend/logs"
mkdir -p "$LOGS"

avisar() {
  echo "$1" >&2
  command -v osascript >/dev/null && osascript -e "display alert \"Nexo\" message \"$1\"" >/dev/null
}

# O ícone roda sem o Terminal, então o Node pode não estar no PATH: procura onde
# o Terminal do usuário o encontraria (nvm, Homebrew ou o shell de login).
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null && [ -s "$HOME/.nvm/nvm.sh" ]; then
  . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1
fi
if ! command -v node >/dev/null; then
  NODE_DO_SHELL="$("${SHELL:-/bin/zsh}" -ilc 'command -v node' 2>/dev/null | tail -1)"
  [ -x "$NODE_DO_SHELL" ] && export PATH="$(dirname "$NODE_DO_SHELL"):$PATH"
fi
if ! command -v node >/dev/null; then
  avisar "Node não encontrado. Instale o Node (etapa 1 do INSTALACAO.md)."
  exit 1
fi

ligado() { lsof -tiTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

# 1. Servidor
if ! ligado 1201; then
  cd "$PROJETO/backend" && nohup node server.js >>"$LOGS/servidor.log" 2>&1 </dev/null &
fi

# 2. Tela, a partir do build (npm run build)
if ! ligado 3000; then
  if [ ! -f "$PROJETO/.next/standalone/server.js" ]; then
    avisar "Falta o build da tela. Na pasta do projeto, rode: npm run build"
    exit 1
  fi
  cd "$PROJETO/.next/standalone" && PORT=3000 HOSTNAME=localhost \
    nohup node server.js >>"$LOGS/tela.log" 2>&1 </dev/null &
fi

# 3. Espera as duas partes responderem (até 60 s) e abre o navegador
for _ in $(seq 1 60); do
  if ligado 1201 && curl -s -o /dev/null http://localhost:3000; then
    command -v open >/dev/null && open "http://localhost:3000" || xdg-open "http://localhost:3000" >/dev/null 2>&1
    exit 0
  fi
  sleep 1
done
avisar "O sistema não respondeu em 60 segundos. Veja backend/logs/servidor.log e tela.log."
exit 1
