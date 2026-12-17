# Liga o Nexo (Windows): servidor na porta 1201 e tela na 3000, a partir do build.
# Roda escondido e anota tudo em backend\logs\. Pode ser chamado várias vezes:
# o que já estiver ligado não liga de novo. No fim abre o navegador.
#
# Ver os logs ao vivo:  Get-Content backend\logs\servidor.log -Wait
# Desligar:             scripts\iniciar\nexo-parar.ps1

$Projeto = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Logs = Join-Path $Projeto 'backend\logs'
New-Item -ItemType Directory -Force -Path $Logs | Out-Null

function Avisar($texto) {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show($texto, 'Nexo') | Out-Null
}

function Ligado($porta) {
  [bool](Get-NetTCPConnection -LocalPort $porta -State Listen -ErrorAction SilentlyContinue)
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Avisar 'Node não encontrado. Instale o Node (etapa 1 do INSTALACAO.md).'
  exit 1
}

# O servidor usa o programa openssl para ler e assinar com o certificado digital
# (e para o certificado de teste do Simulado). No Windows ele vem com o Git, numa
# pasta que só o Git Bash enxerga: o ícone a entrega ao servidor.
if (-not (Get-Command openssl -ErrorAction SilentlyContinue)) {
  $git = Get-Command git -ErrorAction SilentlyContinue
  $raizGit = if ($git) { Split-Path (Split-Path $git.Source -Parent) -Parent } else { Join-Path $env:ProgramFiles 'Git' }
  foreach ($pasta in @('mingw64\bin', 'usr\bin')) {
    $caminho = Join-Path $raizGit $pasta
    if (Test-Path (Join-Path $caminho 'openssl.exe')) { $env:Path = "$caminho;$env:Path"; break }
  }
}
if (-not (Get-Command openssl -ErrorAction SilentlyContinue)) {
  Avisar 'Programa openssl não encontrado. Ele vem com o Git para Windows (etapa 1 do INSTALACAO.md).'
  exit 1
}

# 1. Servidor. O cmd /c com >> acrescenta no log, igual ao Mac.
if (-not (Ligado 1201)) {
  $log = Join-Path $Logs 'servidor.log'
  Start-Process -FilePath 'cmd.exe' -WindowStyle Hidden `
    -WorkingDirectory (Join-Path $Projeto 'backend') `
    -ArgumentList "/c node server.js >> `"$log`" 2>&1"
}

# 2. Tela, a partir do build (npm run build)
if (-not (Ligado 3000)) {
  $standalone = Join-Path $Projeto '.next\standalone'
  if (-not (Test-Path (Join-Path $standalone 'server.js'))) {
    Avisar 'Falta o build da tela. Na pasta do projeto, rode: npm run build'
    exit 1
  }
  $log = Join-Path $Logs 'tela.log'
  Start-Process -FilePath 'cmd.exe' -WindowStyle Hidden `
    -WorkingDirectory $standalone `
    -ArgumentList "/c set PORT=3000&& set HOSTNAME=localhost&& node server.js >> `"$log`" 2>&1"
}

# 3. Espera as duas partes ligarem (até 60 s) e abre o navegador
for ($i = 0; $i -lt 60; $i++) {
  if ((Ligado 1201) -and (Ligado 3000)) {
    Start-Sleep -Seconds 1
    Start-Process 'http://localhost:3000'
    exit 0
  }
  Start-Sleep -Seconds 1
}
Avisar 'O sistema não respondeu em 60 segundos. Veja backend\logs\servidor.log e tela.log.'
exit 1
