<#
.SYNOPSIS
    Verifica, compila o executavel local e publica uma GitHub Release assinada para o Gemini Code.

.EXAMPLE
    .\release.ps1 -Version 0.2.1 -LocalRelease
    Compila, assina com minisign localmente, gera latest.json e publica a release direto do seu PC (sem esperar GitHub Actions).

.EXAMPLE
    .\release.ps1 -Version 0.2.1 -WatchCi
    Atualiza a versao, faz commit/push e envia a tag v0.2.1 para o GitHub Actions gerar e publicar a release.

.EXAMPLE
    .\release.ps1 -SkipRelease
    Apenas roda checks, compila e atualiza Gemini-Code.exe localmente sem publicar tag/release no GitHub.
#>
[CmdletBinding()]
param(
    [string]$Version,
    [string]$Notes,
    [string]$KeyPath = "$env:USERPROFILE\.tauri\gemini-code.key",
    [switch]$LocalRelease,
    [switch]$Prerelease,
    [switch]$SkipChecks,
    [switch]$SkipRelease,
    [switch]$WatchCi,
    [switch]$CleanAll,
    [switch]$NoClean,
    [Alias("h")]
    [switch]$Help
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

if ($Help) {
    Write-Host @"
Gemini Code - Release & Build Script (release.ps1)

USO:
  .\release.ps1 [opcoes]

PARAMETROS:
  -Version <semver>   Atualiza a versao em src-tauri/Cargo.toml, package.json e
                      src-tauri/tauri.conf.json (ex: 0.2.1 ou 0.3.0-beta.1).
                      Se omitido, usa a versao atual configurada no projeto.
  -LocalRelease       Compila o instalador NSIS + assinatura minisign + latest.json
                      diretamente no seu PC e publica via 'gh release create' sem
                      esperar o GitHub Actions (~1-2 min no total).
  -KeyPath <caminho>  Caminho da chave privada minisign para -LocalRelease
                      (padrao: %USERPROFILE%\.tauri\gemini-code.key).
  -Notes <texto>      Texto customizado para as notas da GitHub Release (-LocalRelease).
                      Se omitido, usa --generate-notes automaticamente.
  -Prerelease         Marca a GitHub Release como pre-release (-LocalRelease).
  -SkipChecks         Pula cargo clippy, cargo test, typecheck, lint e vitest.
  -SkipRelease        Compila e atualiza Gemini-Code.exe localmente sem publicar release.
  -WatchCi            No modo GitHub Actions (sem -LocalRelease), acompanha o workflow.
  -CleanAll           Ao final, executa 'cargo clean' completo (debug + release).
  -NoClean            Nao limpa target/debug automaticamente ao final do script.
  -Help, -h           Exibe esta ajuda e sai.

EXEMPLOS:
  .\release.ps1 -Version 0.2.1 -LocalRelease
  .\release.ps1 -Version 0.2.1 -LocalRelease -SkipChecks
  .\release.ps1 -Version 0.2.1 -WatchCi
  .\release.ps1 -SkipRelease
"@
    exit 0
}

function Write-Utf8NoBom {
    param(
        [string]$Path,
        [string]$Content
    )
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Content, $utf8NoBom)
}

function Invoke-Step {
    param(
        [string]$Label,
        [scriptblock]$Action
    )
    Write-Host "`n==> $Label" -ForegroundColor Cyan
    & $Action
    if ($LASTEXITCODE -ne 0) {
        throw "Step failed ($LASTEXITCODE): $Label"
    }
}

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Push-Location $root

try {
    $tauriConfPath = Join-Path $root "src-tauri\tauri.conf.json"
    $packageJsonPath = Join-Path $root "package.json"
    $cargoTomlPath = Join-Path $root "src-tauri\Cargo.toml"

    $tauriConf = Get-Content $tauriConfPath -Raw | ConvertFrom-Json
    $currentVersion = [string]$tauriConf.version

    if ([string]::IsNullOrWhiteSpace($Version)) {
        $targetVersion = $currentVersion
    } else {
        $targetVersion = $Version.Trim().TrimStart("v", "V")
        if ($targetVersion -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') {
            throw "Invalid SemVer version: '$targetVersion' (expected e.g. 0.2.1 or 0.3.0-beta.1)"
        }
    }

    if ($LocalRelease -and -not $SkipRelease) {
        if ([string]::IsNullOrWhiteSpace($env:TAURI_SIGNING_PRIVATE_KEY)) {
            if (-not (Test-Path $KeyPath)) {
                throw "Minisign private key not found at '$KeyPath'. Pass -KeyPath or set TAURI_SIGNING_PRIVATE_KEY."
            }
            $env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content -Raw $KeyPath).Trim()
        }
        if ($null -eq $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD) {
            $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""
        }
    }

    $bumped = $targetVersion -ne $currentVersion
    if ($bumped) {
        Write-Host "==> Bumping version: $currentVersion -> $targetVersion" -ForegroundColor Cyan

        # 1. src-tauri/Cargo.toml
        $cargoRaw = Get-Content $cargoTomlPath -Raw
        $cargoUpdated = [regex]::Replace(
            $cargoRaw,
            '(?m)^version\s*=\s*"[^"]+"',
            "version = `"$targetVersion`"",
            1
        )
        Write-Utf8NoBom -Path $cargoTomlPath -Content $cargoUpdated

        # 2. package.json
        $pkgRaw = Get-Content $packageJsonPath -Raw
        $pkgUpdated = [regex]::Replace(
            $pkgRaw,
            '"version"\s*:\s*"[^"]+"',
            "`"version`": `"$targetVersion`"",
            1
        )
        Write-Utf8NoBom -Path $packageJsonPath -Content $pkgUpdated

        # 3. src-tauri/tauri.conf.json
        $tauriRaw = Get-Content $tauriConfPath -Raw
        $tauriUpdated = [regex]::Replace(
            $tauriRaw,
            '"version"\s*:\s*"[^"]+"',
            "`"version`": `"$targetVersion`"",
            1
        )
        Write-Utf8NoBom -Path $tauriConfPath -Content $tauriUpdated

        # 4. Refresh src-tauri/Cargo.lock
        Invoke-Step "Sync src-tauri/Cargo.lock (cargo check)" {
            cargo check --manifest-path src-tauri/Cargo.toml
        }
    }

    if (-not $SkipChecks) {
        Invoke-Step "Frontend typecheck (bun run typecheck)" {
            bun run typecheck
        }
        Invoke-Step "Frontend lint (bun run lint)" {
            bun run lint
        }
        Invoke-Step "Frontend tests (bun run test)" {
            bun run test
        }
        Invoke-Step "Rust lint (cargo clippy)" {
            cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
        }
        Invoke-Step "Rust tests (cargo test)" {
            cargo test --manifest-path src-tauri/Cargo.toml
        }
    }

    if ($LocalRelease -and -not $SkipRelease) {
        Invoke-Step "Build signed release binary & NSIS installer locally (bun run tauri build --bundles nsis)" {
            bun run tauri build --bundles nsis
        }
    } else {
        Invoke-Step "Build local release binary (bun run tauri build --no-bundle)" {
            bun run tauri build --no-bundle
        }
    }

    $standaloneSrc = Join-Path $root "src-tauri\target\release\gemini-code.exe"
    $standaloneDst = Join-Path $root "Gemini-Code.exe"
    if (-not (Test-Path $standaloneSrc)) {
        throw "Standalone binary not found at $standaloneSrc"
    }
    try {
        Copy-Item -Force $standaloneSrc $standaloneDst
        Write-Host "==> Updated local executable: $standaloneDst" -ForegroundColor Green
    }
    catch {
        Write-Warning "Could not overwrite $standaloneDst (is Gemini-Code.exe currently running?). Binary is still available at $standaloneSrc."
    }

    $dirtyVersionFiles = git status --porcelain package.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json
    if ($bumped -or -not [string]::IsNullOrWhiteSpace($dirtyVersionFiles)) {
        Invoke-Step "Commit and push version bump v$targetVersion" {
            git add package.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json
            git commit -m "chore(release): bump version to v$targetVersion"
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
            git push origin main
        }
    }

    if (-not $SkipRelease) {
        $tag = "v$targetVersion"

        if ($LocalRelease) {
            $nsisDir = Join-Path $root "src-tauri\target\release\bundle\nsis"
            $installer = Get-ChildItem -Path $nsisDir -Filter "*_${targetVersion}_*-setup.exe" | Select-Object -First 1
            if (-not $installer) {
                throw "NSIS installer for version $targetVersion not found in $nsisDir"
            }
            $sigPath = "$($installer.FullName).sig"
            if (-not (Test-Path $sigPath)) {
                throw "Minisign signature file not found at $sigPath"
            }

            $signature = (Get-Content -Raw $sigPath).Trim()
            $ghInstallerName = $installer.Name -replace ' ', '.'
            $pubDate = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
            $releaseNotes = if (-not [string]::IsNullOrWhiteSpace($Notes)) {
                $Notes
            } else {
                "Gemini Code $tag"
            }

            $latestObj = [ordered]@{
                version   = $targetVersion
                notes     = $releaseNotes
                pub_date  = $pubDate
                platforms = [ordered]@{
                    "windows-x86_64" = [ordered]@{
                        signature = $signature
                        url       = "https://github.com/Cl0udShifter/gemini-code/releases/download/$tag/$ghInstallerName"
                    }
                }
            }
            $latestPath = Join-Path $nsisDir "latest.json"
            Write-Utf8NoBom -Path $latestPath -Content ($latestObj | ConvertTo-Json -Depth 5)
            Write-Host "==> Generated signed latest.json at $latestPath" -ForegroundColor Green

            $ghArgs = @(
                "release", "create", $tag,
                $installer.FullName,
                $sigPath,
                $latestPath,
                "--title", "Gemini Code $tag"
            )
            if ($Prerelease) {
                $ghArgs += "--prerelease"
            }
            if (-not [string]::IsNullOrWhiteSpace($Notes)) {
                $ghArgs += @("--notes", $Notes)
            } else {
                $ghArgs += "--generate-notes"
            }

            Invoke-Step "Publish signed GitHub Release $tag directly from local PC" {
                & gh @ghArgs
            }
        } else {
            $existingTag = git tag -l $tag
            if ([string]::IsNullOrWhiteSpace($existingTag)) {
                Invoke-Step "Create and push tag $tag (triggers signed GitHub Actions release)" {
                    git tag $tag
                    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
                    git push origin $tag
                }
            } else {
                Write-Warning "Tag $tag already exists locally. Skipping tag creation; pass a new -Version to publish a new release."
            }

            if ($WatchCi) {
                Start-Sleep -Seconds 3
                $runId = gh run list --limit 1 --json databaseId --jq '.[0].databaseId'
                if (-not [string]::IsNullOrWhiteSpace($runId)) {
                    Invoke-Step "Watch GitHub Actions Release run #$runId" {
                        gh run watch $runId --exit-status
                    }
                }
            }
        }
    }

    if (-not $NoClean) {
        if ($CleanAll) {
            Invoke-Step "Clean entire Cargo target directory (cargo clean)" {
                cargo clean --manifest-path src-tauri/Cargo.toml
            }
        } else {
            Invoke-Step "Clean Cargo dev cache (cargo clean --profile dev)" {
                cargo clean --manifest-path src-tauri/Cargo.toml --profile dev
            }
        }
    }

    if ($SkipRelease) {
        Write-Host "`nDone (SkipRelease enabled). Local executable ready at $standaloneDst" -ForegroundColor Green
    } elseif ($LocalRelease) {
        Write-Host "`nRelease $tag published directly from your PC (signed NSIS + latest.json) and local Gemini-Code.exe updated." -ForegroundColor Green
    } else {
        Write-Host "`nRelease tag v$targetVersion pushed! GitHub Actions is publishing the signed NSIS installer + latest.json." -ForegroundColor Green
        Write-Host "Local executable updated at: $standaloneDst" -ForegroundColor Green
    }
}
finally {
    Pop-Location
}
