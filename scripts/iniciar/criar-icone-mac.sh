#!/bin/bash
# Cria o ícone "Nexo" na Área de Trabalho do Mac. Dois cliques nele = nexo-iniciar.sh.
# Rode uma vez, na pasta do projeto:  bash scripts/iniciar/criar-icone-mac.sh
set -e
PASTA="$(cd "$(dirname "$0")" && pwd)"
APP="$HOME/Desktop/Nexo.app"

chmod +x "$PASTA/nexo-iniciar.sh" "$PASTA/nexo-parar.sh"
rm -rf "$APP"
osacompile -o "$APP" -e "do shell script quoted form of \"$PASTA/nexo-iniciar.sh\""
cp "$PASTA/nexo.icns" "$APP/Contents/Resources/applet.icns"
codesign --force --deep -s - "$APP" >/dev/null 2>&1 || true
touch "$APP"
echo "Ícone criado: $APP"
