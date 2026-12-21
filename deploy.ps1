<#
.SYNOPSIS
    Compila l'app Angular e la pubblica su Firebase Hosting.

.DESCRIPTION
    Esegue in sequenza:
      1. controlla Node.js, npm, Firebase CLI e login Firebase;
      2. installa le dipendenze se manca node_modules;
      3. esegue la build di produzione (dist/app/browser);
      4. pubblica su Firebase Hosting per il progetto definito in .firebaserc.

.PARAMETER SkipBuild
    Salta la build e usa l'output già presente in dist/app/browser.

.PARAMETER WithRules
    Pubblica anche firestore.rules sul database "comunionedb".
    Senza questo flag l'app potrebbe mostrare un errore di permessi.

.PARAMETER Preview
    Pubblica su un canale di anteprima (firebase hosting:channel:deploy preview)
    invece che sul sito di produzione. Il canale scade dopo 7 giorni.

.EXAMPLE
    .\deploy.ps1

.EXAMPLE
    .\deploy.ps1 -WithRules

.EXAMPLE
    .\deploy.ps1 -SkipBuild -WhatIf
    Mostra cosa farebbe il deploy senza pubblicare nulla.
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [switch]$SkipBuild,
    [switch]$WithRules,
    [switch]$Preview
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$siteUrl = $null

Push-Location $projectRoot
try {
    # ---- Prerequisiti ---------------------------------------------------
    $npm = if (Get-Command npm.cmd -ErrorAction SilentlyContinue) { 'npm.cmd' } else { 'npm' }

    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        throw 'Node.js non trovato nel PATH.'
    }
    if (-not (Get-Command $npm -ErrorAction SilentlyContinue)) {
        throw 'npm non trovato nel PATH.'
    }
    if (-not (Get-Command firebase -ErrorAction SilentlyContinue)) {
        throw 'Firebase CLI non trovata. Installa con: npm install -g firebase-tools'
    }

    if (-not (Test-Path '.firebaserc')) {
        throw '.firebaserc non trovato nella cartella del progetto.'
    }
    $projectId = (Get-Content '.firebaserc' -Raw | ConvertFrom-Json).projects.default
    if (-not $projectId) {
        throw '.firebaserc non contiene projects.default.'
    }

    $loginInfo = (& firebase login:list 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $loginInfo -match 'No authorized accounts') {
        throw "Firebase CLI non autenticata. Esegui prima: firebase login"
    }

    Write-Host "Progetto Firebase : $projectId"
    Write-Host "Account CLI       : $loginInfo"

    # ---- Dipendenze -----------------------------------------------------
    if (-not (Test-Path 'node_modules')) {
        Write-Host 'Dipendenze mancanti: eseguo npm install --legacy-peer-deps...'
        & $npm install --legacy-peer-deps --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) {
            throw "npm install fallito (exit $LASTEXITCODE)."
        }
    }

    # ---- Build ----------------------------------------------------------
    if (-not $SkipBuild) {
        Write-Host 'Build di produzione in corso...'
        & $npm run build
        if ($LASTEXITCODE -ne 0) {
            throw "Build fallita (exit $LASTEXITCODE)."
        }
    }

    $publicDir = Join-Path $projectRoot 'dist/app/browser'
    if (-not (Test-Path (Join-Path $publicDir 'index.html'))) {
        throw "Build non trovata in $publicDir. Esegui senza -SkipBuild."
    }

    # ---- Firestore rules (opzionale) ------------------------------------
    if ($WithRules) {
        if ($PSCmdlet.ShouldProcess("regole Firestore del database 'comunionedb'", 'Deploy')) {
            Write-Host 'Pubblico le regole Firestore...'
            & firebase deploy --only firestore:rules --project $projectId
            if ($LASTEXITCODE -ne 0) {
                throw "Deploy delle regole Firestore fallito (exit $LASTEXITCODE)."
            }
        }
    }

    # ---- Hosting --------------------------------------------------------
    if ($Preview) {
        if ($PSCmdlet.ShouldProcess('canale di anteprima Firebase Hosting', 'Deploy')) {
            Write-Host 'Deploy sul canale di anteprima...'
            & firebase hosting:channel:deploy preview --project $projectId
            if ($LASTEXITCODE -ne 0) {
                throw "Deploy di anteprima fallito (exit $LASTEXITCODE)."
            }
        }
    }
    else {
        $siteUrl = "https://$projectId.web.app"
        if ($PSCmdlet.ShouldProcess("$siteUrl (Hosting)", 'Deploy')) {
            Write-Host 'Deploy su Firebase Hosting...'
            & firebase deploy --only hosting --project $projectId
            if ($LASTEXITCODE -ne 0) {
                throw "Deploy su Firebase Hosting fallito (exit $LASTEXITCODE)."
            }
        }
    }

    Write-Host ''
    if ($WhatIfPreference) {
        Write-Host 'Simulazione completata: nessuna modifica è stata pubblicata.' -ForegroundColor Yellow
    }
    else {
        Write-Host 'Deploy completato.' -ForegroundColor Green
        if ($siteUrl) {
            Write-Host "App online: $siteUrl" -ForegroundColor Green
        }
        if (-not $WithRules) {
            Write-Host 'Promemoria: se l''app mostra "Accesso negato dal database", esegui: .\deploy.ps1 -WithRules' -ForegroundColor Yellow
        }
        Write-Host 'Al primo accesso, con database vuoto, premi "Inizializza database condiviso".'
    }
}
catch {
    Write-Host ''
    Write-Host "ERRORE: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
finally {
    Pop-Location
}
