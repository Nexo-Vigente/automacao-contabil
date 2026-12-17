# Desliga o Nexo (Windows): encerra o que estiver ouvindo nas portas 1201 e 3000.
foreach ($porta in 1201, 3000) {
  $conexoes = Get-NetTCPConnection -LocalPort $porta -State Listen -ErrorAction SilentlyContinue
  if ($conexoes) {
    $conexoes | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
    Write-Host "Porta ${porta}: desligado."
  } else {
    Write-Host "Porta ${porta}: já estava desligado."
  }
}
