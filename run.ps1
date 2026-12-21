<#
.SYNOPSIS
    Avvia l'app Angular in locale.

.DESCRIPTION
    Controlla Node.js, installa le dipendenze se manca node_modules
    (con --legacy-peer-deps, necessario con npm 10 su questo progetto),
    avvia "ng serve" e apre il browser quando il server è pronto.

.PARAMETER Port
    Porta del server di sviluppo. Default: 4200.

.PARAMETER NoBrowser
    Non aprire automaticamente il browser.

.EXAMPLE
    .\run.ps1

.EXAMPLE
    .\run.ps1 -Port 4300 -NoBrowser
#>
[CmdletBinding()]
param(
    [int]$Port = 4200,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$browserJob = $null

Push-Location $projectRoot
try {
    $npm = if (Get-Command npm.cmd -ErrorAction SilentlyContinue) { 'npm.cmd' } else { 'npm' }

    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        throw 'Node.js non trovato nel PATH.'
    }
    if (-not (Get-Command $npm -ErrorAction SilentlyContinue)) {
        throw 'npm non trovato nel PATH.'
    }
    Write-Host "Node.js: $(node --version)"

    $portInUse = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if ($portInUse) {
        throw "La porta $Port è già in uso. Chiudi l'altro processo o usa -Port con un'altra porta."
    }

    if (-not (Test-Path 'node_modules')) {
        Write-Host 'Dipendenze mancanti: eseguo npm install --legacy-peer-deps...'
        & $npm install --legacy-peer-deps --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) {
            throw "npm install fallito (exit $LASTEXITCODE)."
        }
    }

    # Apre il browser solo quando la porta risponde davvero.
    if (-not $NoBrowser) {
        $browserJob = Start-Job -ScriptBlock {
            param($port, $url)
            for ($i = 0; $i -lt 240; $i++) {
                $client = $null
                try {
                    $client = [System.Net.Sockets.TcpClient]::new()
                    $client.Connect('127.0.0.1', $port)
                    $client.Close()
                    Start-Process $url
                    return
                }
                catch {
                    if ($client) { $client.Dispose() }
                    Start-Sleep -Milliseconds 500
                }
            }
        } -ArgumentList $Port, "http://localhost:$Port/"
    }

    Write-Host "Avvio il server di sviluppo su http://localhost:$Port/ ..."
    Write-Host 'Premi Ctrl+C per fermarlo.'
    Write-Host ''

    & $npm start -- --port $Port
    if ($LASTEXITCODE -ne 0) {
        throw "ng serve è terminato con errore (exit $LASTEXITCODE)."
    }
}
catch {
    Write-Host ''
    Write-Host "ERRORE: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
finally {
    if ($browserJob) {
        Stop-Job $browserJob -ErrorAction SilentlyContinue
        Remove-Job $browserJob -Force -ErrorAction SilentlyContinue
    }
    Pop-Location
}
