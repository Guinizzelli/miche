param(
    [ValidateSet("menu", "start-all", "stop-all", "restart-all", "status")]
    [string]$Command = "menu"
)

$ErrorActionPreference = "Stop"

# Some shells can inherit both `Path` and `PATH`. PowerShell's Start-Process
# then fails while building the child environment dictionary. Normalize only
# this launcher process, leaving the user's machine-wide environment untouched.
$ProcessPath = [Environment]::GetEnvironmentVariable("Path", "Process")
if ($ProcessPath) {
    [Environment]::SetEnvironmentVariable("PATH", $null, "Process")
    [Environment]::SetEnvironmentVariable("Path", $ProcessPath, "Process")
}

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$StateDir = Join-Path $Root ".launcher"
$LogDir = Join-Path $Root "logs"

New-Item -ItemType Directory -Force -Path $StateDir | Out-Null
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

$Services = @{
    backend = @{
        Label = "Backend"
        WorkDir = Join-Path $Root "backend"
        Url = "http://localhost:3001"
        DevCommand = ".\node_modules\.bin\tsx.cmd watch src/index.ts"
    }
    frontend = @{
        Label = "Frontend"
        WorkDir = Join-Path $Root "frontend"
        Url = "http://localhost:3000"
        DevCommand = ".\node_modules\.bin\next.cmd dev"
    }
}

$Ports = @{
    backend = 3001
    frontend = 3000
}

$Minio = @{
    Name = "minio"
    Image = "minio/minio:latest"
    ApiUrl = "http://localhost:9000"
    ConsoleUrl = "http://localhost:9001"
}

$DockerDesktopExeCandidates = @(
    "$Env:ProgramFiles\Docker\Docker\Docker Desktop.exe",
    "$Env:LocalAppData\Docker\Docker Desktop.exe"
)

function Get-PidFile($Name) {
    Join-Path $StateDir "$Name.pid"
}

function Get-ServicePid($Name) {
    $pidFile = Get-PidFile $Name
    if (-not (Test-Path $pidFile)) {
        return $null
    }

    $raw = (Get-Content -LiteralPath $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    $parsed = 0
    if (-not [int]::TryParse($raw, [ref]$parsed)) {
        return $null
    }
    return $parsed
}

function Test-ServiceRunning($Name) {
    $servicePid = Get-ServicePid $Name
    if (-not $servicePid) {
        return $false
    }
    if (Get-Process -Id $servicePid -ErrorAction SilentlyContinue) {
        return $true
    }

    Remove-Item -LiteralPath (Get-PidFile $Name) -Force -ErrorAction SilentlyContinue
    return $false
}

function New-LogPath($Name, $Stream) {
    $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
    Join-Path $LogDir "$Name.$stamp.$Stream.log"
}

function Get-LatestLogPath($Name, $Stream) {
    $latest = Get-ChildItem -LiteralPath $LogDir -Filter "$Name.*.$Stream.log" -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
    if ($latest) {
        return $latest.FullName
    }

    $legacy = Join-Path $LogDir "$Name.$Stream.log"
    if (Test-Path $legacy) {
        return $legacy
    }
    return $null
}

function Read-LogTail($Path, $Tail = 80) {
    try {
        $share = [System.IO.FileShare]([int][System.IO.FileShare]::ReadWrite -bor [int][System.IO.FileShare]::Delete)
        $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, $share)
        try {
            $reader = [System.IO.StreamReader]::new($fs, [System.Text.Encoding]::UTF8, $true)
            try {
                $content = $reader.ReadToEnd()
            } finally {
                $reader.Dispose()
            }
        } finally {
            $fs.Dispose()
        }
        if (-not $content) {
            return @()
        }
        $lines = $content -split "`r?`n"
        return @($lines | Select-Object -Last $Tail)
    } catch {
        return @("Impossible de lire le log: $($_.Exception.Message)")
    }
}

function Test-PortOpen($Port) {
    try {
        $client = [System.Net.Sockets.TcpClient]::new()
        $async = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
        $connected = $async.AsyncWaitHandle.WaitOne(200)
        if ($connected) {
            $client.EndConnect($async)
        }
        $client.Close()
        return $connected
    } catch {
        return $false
    }
}

function Get-PortProcessIds($Port) {
    $lines = & netstat.exe -ano -p tcp 2>$null | Select-String -Pattern "LISTENING"
    $ids = @()
    foreach ($line in $lines) {
        $text = $line.ToString().Trim()
        if ($text -notmatch "[:.]$Port\s+") {
            continue
        }
        $parts = $text -split "\s+"
        $pidText = $parts[-1]
        $parsed = 0
        if ([int]::TryParse($pidText, [ref]$parsed)) {
            $ids += $parsed
        }
    }
    return @($ids | Select-Object -Unique)
}

function Start-MichelleService($Name) {
    $service = $Services[$Name]
    if (Test-ServiceRunning $Name) {
        Write-Host "$($service.Label) est deja lance." -ForegroundColor Yellow
        return
    }
    $port = $Ports[$Name]
    if ($port -and (Test-PortOpen $port)) {
        Write-Host "$($service.Label): le port $port repond deja, mais le launcher ne suit pas son PID." -ForegroundColor Yellow
        Write-Host "Utilise le Gestionnaire des taches, ferme l'ancien serveur, ou relance le launcher en administrateur puis Stop tout." -ForegroundColor Yellow
        return
    }

    if (-not (Test-Path (Join-Path $service.WorkDir "node_modules"))) {
        Write-Host "$($service.Label): node_modules introuvable. Lance npm install dans $($service.WorkDir)." -ForegroundColor Yellow
    }

    $outLog = New-LogPath $Name "out"
    $errLog = New-LogPath $Name "err"
    Set-Content -LiteralPath $outLog -Value "[$(Get-Date -Format s)] Starting $($service.Label)..." -Encoding UTF8
    Set-Content -LiteralPath $errLog -Value "" -Encoding UTF8

    $escapedWorkDir = $service.WorkDir -replace "'", "''"
    $devCommand = "Set-Location -LiteralPath '$escapedWorkDir'; $($service.DevCommand)"
    $proc = Start-Process `
        -FilePath "powershell.exe" `
        -ArgumentList @("-NoProfile", "-NoExit", "-ExecutionPolicy", "Bypass", "-Command", $devCommand) `
        -WorkingDirectory $service.WorkDir `
        -RedirectStandardOutput $outLog `
        -RedirectStandardError $errLog `
        -WindowStyle Hidden `
        -PassThru

    Set-Content -LiteralPath (Get-PidFile $Name) -Value $proc.Id -Encoding ASCII
    Write-Host "$($service.Label) lance (PID $($proc.Id))." -ForegroundColor Green
}

function Stop-ProcessTree($ProcessId) {
    if (-not $ProcessId) {
        return $true
    }

    # `npm run dev` starts a small tree (`cmd` -> npm -> node/next/tsx).
    # Windows' taskkill is the most reliable way to stop the full tree from
    # a simple local launcher, including child processes that keep ports busy.
    try {
        & taskkill.exe /PID $ProcessId /T /F 2>$null | Out-Null
    } catch {
        # Continue with Stop-Process below; the caller checks the final state.
    }

    if (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue) {
        try {
            Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
        } catch {
            # The caller reports the remaining process.
        }
    }

    for ($i = 0; $i -lt 10; $i++) {
        if (-not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)) {
            return $true
        }
        Start-Sleep -Milliseconds 250
    }

    return -not [bool](Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)
}

function Stop-MichelleService($Name) {
    $service = $Services[$Name]
    $servicePid = Get-ServicePid $Name
    if (-not $servicePid -or -not (Get-Process -Id $servicePid -ErrorAction SilentlyContinue)) {
        $portPids = Get-PortProcessIds $Ports[$Name]
        if ($portPids.Count -gt 0) {
            Write-Host "$($service.Label) utilise le port $($Ports[$Name]) mais n'etait pas suivi par le launcher. Arret par port..." -ForegroundColor Yellow
            $allStopped = $true
            foreach ($portPid in $portPids) {
                if (-not (Stop-ProcessTree $portPid)) {
                    $allStopped = $false
                    Write-Host "$($service.Label): impossible d'arreter le PID $portPid." -ForegroundColor Yellow
                }
            }
            Remove-Item -LiteralPath (Get-PidFile $Name) -Force -ErrorAction SilentlyContinue
            if ($allStopped) {
                Write-Host "$($service.Label) arrete." -ForegroundColor Green
            } else {
                Write-Host "$($service.Label) peut encore tourner. Relance le launcher en administrateur si besoin." -ForegroundColor Yellow
            }
            return
        } else {
            Remove-Item -LiteralPath (Get-PidFile $Name) -Force -ErrorAction SilentlyContinue
            Write-Host "$($service.Label) n'est pas lance." -ForegroundColor Yellow
            return
        }
    }

    if (Stop-ProcessTree $servicePid) {
        Remove-Item -LiteralPath (Get-PidFile $Name) -Force -ErrorAction SilentlyContinue
        Write-Host "$($service.Label) arrete." -ForegroundColor Green
    } else {
        Write-Host "$($service.Label) tourne encore (PID $servicePid). Ferme-le depuis le gestionnaire des taches ou relance le launcher en administrateur." -ForegroundColor Yellow
    }
}

function Stop-AllMichelleServices {
    foreach ($name in @("frontend", "backend")) {
        Stop-MichelleService $name
    }

    foreach ($name in @("frontend", "backend")) {
        $service = $Services[$name]
        $port = $Ports[$name]
        $portPids = Get-PortProcessIds $port
        foreach ($portPid in $portPids) {
            Write-Host "$($service.Label): port $port encore utilise par PID $portPid, arret force..." -ForegroundColor Yellow
            if (Stop-ProcessTree $portPid) {
                Write-Host "$($service.Label): PID $portPid arrete." -ForegroundColor Green
            } else {
                Write-Host "$($service.Label): impossible d'arreter PID $portPid. Relance le launcher en administrateur si besoin." -ForegroundColor Yellow
            }
        }
        if ((Get-PortProcessIds $port).Count -eq 0) {
            Remove-Item -LiteralPath (Get-PidFile $name) -Force -ErrorAction SilentlyContinue
        }
    }
}

function Start-AllMichelleServices {
    Start-MichelleService "backend"
    Start-Sleep -Seconds 2
    Start-MichelleService "frontend"
}

function Restart-AllMichelleServices {
    Write-Host "Restart complet: stop all puis relance backend + frontend..." -ForegroundColor Cyan
    Stop-AllMichelleServices
    Start-Sleep -Seconds 2
    Start-AllMichelleServices
}

function Show-Status {
    Write-Host ""
    Write-Host "Statut" -ForegroundColor Cyan
    foreach ($name in @("backend", "frontend")) {
        $service = $Services[$name]
        if (Test-ServiceRunning $name) {
            $servicePid = Get-ServicePid $name
            Write-Host "  $($service.Label): running (PID $servicePid) - $($service.Url)" -ForegroundColor Green
        } elseif (Test-PortOpen $Ports[$name]) {
            Write-Host "  $($service.Label): port $($Ports[$name]) deja utilise, PID non suivi - $($service.Url)" -ForegroundColor Yellow
        } else {
            Write-Host "  $($service.Label): stopped" -ForegroundColor DarkGray
        }
    }
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        Write-Host "  Docker: CLI introuvable" -ForegroundColor DarkGray
    } elseif (Test-DockerRunning) {
        $version = (& docker version --format "{{.Server.Version}}" 2>$null)
        Write-Host "  Docker: running ($version)" -ForegroundColor Green
        $minioStatus = Get-DockerContainerStatus $Minio.Name
        if ($minioStatus -eq "running") {
            Write-Host "  MinIO: running - $($Minio.ApiUrl) / console $($Minio.ConsoleUrl)" -ForegroundColor Green
        } elseif ($minioStatus -eq "missing") {
            Write-Host "  MinIO: missing" -ForegroundColor DarkGray
        } else {
            Write-Host "  MinIO: $minioStatus" -ForegroundColor DarkGray
        }
    } else {
        Write-Host "  Docker: stopped/unreachable" -ForegroundColor DarkGray
        Write-Host "  MinIO: unavailable" -ForegroundColor DarkGray
    }
    Write-Host ""
}

function Show-Logs($Name) {
    $service = $Services[$Name]
    $outLog = Get-LatestLogPath $Name "out"
    $errLog = Get-LatestLogPath $Name "err"

    Write-Host ""
    Write-Host "$($service.Label) logs - stdout" -ForegroundColor Cyan
    if ($outLog -and (Test-Path $outLog)) {
        Write-Host $outLog -ForegroundColor DarkGray
        Read-LogTail $outLog 120 | ForEach-Object { Write-Host $_ }
    } else {
        Write-Host "Aucun log stdout." -ForegroundColor DarkGray
    }

    Write-Host ""
    Write-Host "$($service.Label) logs - stderr" -ForegroundColor Cyan
    if ($errLog -and (Test-Path $errLog)) {
        Write-Host $errLog -ForegroundColor DarkGray
        Read-LogTail $errLog 80 | ForEach-Object { Write-Host $_ }
    } else {
        Write-Host "Aucun log stderr." -ForegroundColor DarkGray
    }
    Write-Host ""
}

function Open-Browser($Url) {
    Start-Process $Url | Out-Null
}

function Test-DockerRunning {
    $docker = Get-Command docker -ErrorAction SilentlyContinue
    if (-not $docker) {
        return $false
    }

    $oldErrorActionPreference = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $null = & docker info 2>$null
        return $LASTEXITCODE -eq 0
    } catch {
        return $false
    } finally {
        $ErrorActionPreference = $oldErrorActionPreference
    }
}

function Invoke-Docker($Arguments) {
    $oldErrorActionPreference = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $output = & docker @Arguments 2>&1
        return @{
            ExitCode = $LASTEXITCODE
            Output = @($output)
        }
    } catch {
        return @{
            ExitCode = 1
            Output = @($_.Exception.Message)
        }
    } finally {
        $ErrorActionPreference = $oldErrorActionPreference
    }
}

function Get-DockerContainerStatus($Name) {
    if (-not (Test-DockerRunning)) {
        return "docker-unreachable"
    }

    $result = Invoke-Docker @("inspect", "-f", "{{.State.Status}}", $Name)
    if ($result.ExitCode -ne 0) {
        return "missing"
    }
    return (($result.Output | Select-Object -First 1) -as [string]).Trim()
}

function Start-DockerEngine {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        Write-Host "Docker CLI introuvable. Installe Docker Desktop ou ajoute docker au PATH." -ForegroundColor Yellow
        return
    }

    if (Test-DockerRunning) {
        Write-Host "Docker est deja lance." -ForegroundColor Green
        return
    }

    Write-Host "Tentative de demarrage du service Docker sans ouvrir l'interface..." -ForegroundColor Cyan
    $serviceStarted = $false
    try {
        $service = Get-Service -Name "com.docker.service" -ErrorAction SilentlyContinue
        if ($service -and $service.Status -ne "Running") {
            Start-Service -Name "com.docker.service" -ErrorAction Stop
        }
        $serviceStarted = $true
    } catch {
        Write-Host "Service Docker non demarre: $($_.Exception.Message)" -ForegroundColor Yellow
    }

    if ($serviceStarted) {
        for ($i = 0; $i -lt 12; $i++) {
            Start-Sleep -Seconds 2
            if (Test-DockerRunning) {
                Write-Host "Docker est lance." -ForegroundColor Green
                return
            }
        }
    }

    Write-Host "Le service seul ne suffit pas sur cette installation." -ForegroundColor Yellow
    $dockerDesktopExe = $DockerDesktopExeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $dockerDesktopExe) {
        Write-Host "Docker Desktop executable introuvable." -ForegroundColor Yellow
        return
    }

    Write-Host "Demarrage de Docker Desktop en arriere-plan/minimise..." -ForegroundColor Cyan
    Start-Process -FilePath $dockerDesktopExe -WindowStyle Minimized | Out-Null

    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 2
        if (Test-DockerRunning) {
            Write-Host "Docker est lance." -ForegroundColor Green
            return
        }
    }

    Write-Host "Docker Desktop a ete lance, mais le moteur Docker ne repond pas encore." -ForegroundColor Yellow
}

function Start-Minio {
    if (-not (Test-DockerRunning)) {
        Start-DockerEngine
    }
    if (-not (Test-DockerRunning)) {
        Write-Host "Docker ne repond pas encore. Lance Docker Desktop puis reessaie." -ForegroundColor Yellow
        return
    }

    $status = Get-DockerContainerStatus $Minio.Name
    if ($status -eq "running") {
        Write-Host "MinIO est deja lance." -ForegroundColor Green
        return
    }

    if ($status -eq "missing") {
        Write-Host "Creation du container MinIO local..." -ForegroundColor Cyan
        $result = Invoke-Docker @(
            "run", "-d",
            "--name", $Minio.Name,
            "-p", "9000:9000",
            "-p", "9001:9001",
            "-e", "MINIO_ROOT_USER=minioadmin",
            "-e", "MINIO_ROOT_PASSWORD=minioadmin",
            "-v", "michelle-minio-data:/data",
            $Minio.Image,
            "server", "/data", "--console-address", ":9001"
        )
    } else {
        Write-Host "Demarrage du container MinIO..." -ForegroundColor Cyan
        $result = Invoke-Docker @("start", $Minio.Name)
    }

    if ($result.ExitCode -eq 0) {
        Write-Host "MinIO lance: $($Minio.ApiUrl) / console $($Minio.ConsoleUrl)" -ForegroundColor Green
    } else {
        Write-Host "Impossible de lancer MinIO:" -ForegroundColor Yellow
        $result.Output | ForEach-Object { Write-Host "  $_" -ForegroundColor Yellow }
    }
}

function Stop-Minio {
    if (-not (Test-DockerRunning)) {
        Write-Host "Docker ne repond pas." -ForegroundColor Yellow
        return
    }

    $status = Get-DockerContainerStatus $Minio.Name
    if ($status -eq "missing") {
        Write-Host "Container MinIO introuvable." -ForegroundColor Yellow
        return
    }
    if ($status -ne "running") {
        Write-Host "MinIO n'est pas lance." -ForegroundColor Yellow
        return
    }

    $result = Invoke-Docker @("stop", $Minio.Name)
    if ($result.ExitCode -eq 0) {
        Write-Host "MinIO arrete." -ForegroundColor Green
    } else {
        Write-Host "Impossible d'arreter MinIO:" -ForegroundColor Yellow
        $result.Output | ForEach-Object { Write-Host "  $_" -ForegroundColor Yellow }
    }
}

function Start-FullLocalStack {
    Start-DockerEngine
    Start-Minio
    Start-MichelleService "backend"
    Start-Sleep -Seconds 2
    Start-MichelleService "frontend"
}

function Show-DockerStatus {
    Write-Host ""
    Write-Host "Docker" -ForegroundColor Cyan
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        Write-Host "  Docker CLI: introuvable" -ForegroundColor Yellow
        return
    }

    if (Test-DockerRunning) {
        $version = (& docker version --format "{{.Server.Version}}" 2>$null)
        Write-Host "  Docker: running ($version)" -ForegroundColor Green
    } else {
        Write-Host "  Docker: stopped/unreachable" -ForegroundColor DarkGray
    }
}

function Show-LogsMenu {
    while ($true) {
        Clear-Host
        Write-Host "Michelle Launcher / Logs" -ForegroundColor Cyan
        Write-Host ""
        Show-Status
        Write-Host "[1] Logs backend"
        Write-Host "[2] Logs frontend"
        Write-Host "[0] Retour"
        Write-Host ""

        $choice = Read-Host "Choix"
        try {
            switch ($choice) {
                "1" { Show-Logs "backend" }
                "2" { Show-Logs "frontend" }
                "0" { return }
                default { Write-Host "Choix inconnu." -ForegroundColor Yellow }
            }
        } catch {
            Write-Host "Erreur: $($_.Exception.Message)" -ForegroundColor Red
        }

        if ($choice -ne "0") {
            Write-Host ""
            Read-Host "Entree pour revenir au menu logs"
        }
    }
}

function Show-InfraMenu {
    while ($true) {
        Clear-Host
        Write-Host "Michelle Launcher / Docker et MinIO" -ForegroundColor Cyan
        Write-Host ""
        Show-Status
        Write-Host "[1] Lancer Docker engine"
        Write-Host "[2] Statut Docker"
        Write-Host "[3] Lancer MinIO"
        Write-Host "[4] Stop MinIO"
        Write-Host "[5] Lancer tout (Docker + MinIO + app)"
        Write-Host "[0] Retour"
        Write-Host ""

        $choice = Read-Host "Choix"
        try {
            switch ($choice) {
                "1" { Start-DockerEngine }
                "2" { Show-DockerStatus }
                "3" { Start-Minio }
                "4" { Stop-Minio }
                "5" { Start-FullLocalStack }
                "0" { return }
                default { Write-Host "Choix inconnu." -ForegroundColor Yellow }
            }
        } catch {
            Write-Host "Erreur: $($_.Exception.Message)" -ForegroundColor Red
        }

        if ($choice -ne "0") {
            Write-Host ""
            Read-Host "Entree pour revenir au menu Docker"
        }
    }
}

function Show-Menu {
    Clear-Host
    Write-Host "Michelle Launcher" -ForegroundColor Cyan
    Write-Host ""
    Show-Status
    Write-Host "App"
    Write-Host "  [1] Lancer app"
    Write-Host "  [2] Restart all"
    Write-Host "  [3] Stop all"
    Write-Host "  [4] Ouvrir frontend"
    Write-Host ""
    Write-Host "Secondaire"
    Write-Host "  [L] Logs"
    Write-Host "  [D] Docker / MinIO"
    Write-Host "[R] Rafraichir"
    Write-Host "[0] Quitter"
    Write-Host ""
}

if ($Command -ne "menu") {
    switch ($Command) {
        "start-all" { Start-AllMichelleServices }
        "stop-all" { Stop-AllMichelleServices }
        "restart-all" { Restart-AllMichelleServices }
        "status" { Show-Status }
    }
    return
}

:launcher while ($true) {
    Show-Menu
    $choice = Read-Host "Choix"
    try {
        switch ($choice) {
            "1" { Start-AllMichelleServices }
            "2" { Restart-AllMichelleServices }
            "3" { Stop-AllMichelleServices }
            "4" { Open-Browser $Services.frontend.Url }
            "l" { Show-LogsMenu }
            "L" { Show-LogsMenu }
            "d" { Show-InfraMenu }
            "D" { Show-InfraMenu }
            "r" { }
            "R" { }
            "0" { break launcher }
            default { Write-Host "Choix inconnu." -ForegroundColor Yellow }
        }
    } catch {
        Write-Host "Erreur: $($_.Exception.Message)" -ForegroundColor Red
    }

    if ($choice -notmatch "^(0|1|2|3|4|l|L|d|D|r|R)$") {
        Write-Host ""
        Read-Host "Entree pour revenir au menu"
    } elseif ($choice -ne "0") {
        Start-Sleep -Milliseconds 900
    }
}
