#!/bin/bash
# Desliga o Nexo (Mac e Linux): encerra o que estiver ouvindo nas portas 1201 e 3000.
for porta in 1201 3000; do
  pids="$(lsof -tiTCP:"$porta" -sTCP:LISTEN 2>/dev/null)"
  if [ -n "$pids" ]; then
    kill $pids && echo "Porta $porta: desligado."
  else
    echo "Porta $porta: já estava desligado."
  fi
done
