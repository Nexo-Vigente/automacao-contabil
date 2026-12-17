# Cria o ícone "Nexo" na Área de Trabalho do Windows. Dois cliques nele = nexo-iniciar.ps1.
# Rode uma vez, na pasta do projeto (Git Bash ou PowerShell):
#   powershell -ExecutionPolicy Bypass -File scripts/iniciar/criar-icone-windows.ps1

$Projeto = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Desktop = [Environment]::GetFolderPath('Desktop')
$Atalho = Join-Path $Desktop 'Nexo.lnk'

$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut($Atalho)
$lnk.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $PSScriptRoot 'nexo-iniciar.ps1')`""
$lnk.WorkingDirectory = $Projeto
$lnk.IconLocation = Join-Path $PSScriptRoot 'nexo.ico'
$lnk.Description = 'Liga o Nexo e abre no navegador'
$lnk.Save()
Write-Host "Ícone criado: $Atalho"
