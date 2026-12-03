<#
.SYNOPSIS
    Verifica, compila o executavel local e publica uma GitHub Release assinada para o Gemini Code.

.EXAMPLE
    .\release.ps1
    Valida, compila o Gemini-Code.exe local e dispara a release da versao atual via tag vX.Y.Z.

.EXAMPLE
    .\release.ps1 -Version 0.2.1
    Atualiza a versao em src-tauri/Cargo.toml, package.json e src-tauri/tauri.conf.json, faz commit/push e cria a tag v0.2.1.

.EXAMPLE
    .\release.ps1 -SkipRelease
    Apenas roda checks, compila e atualiza Gemini-Code.exe localmente sem publicar tag/release no GitHub.
#>
[CmdletBinding()]
param(
    [string]$Version,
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
                      src-tauri/tauri.conf.json (ex: 0.2.1 ou 0.3.0-beta.1),
                      faz commit/push e dispara a tag v<semver> para o GitHub Actions
                      gerar o instalador NSIS assinado + latest.json (In-App Update).
                      Se omitido, usa a versao atual configurada no projeto.
  -SkipChecks         Pula cargo clippy, cargo test, typecheck, lint e vitest.
  -SkipRelease        Compila e atualiza Gemini-Code.exe localmente sem criar tag/release.
  -WatchCi            Apos enviar a tag, acompanha o workflow Release no terminal via gh CLI.
  -CleanAll           Ao final, executa 'cargo clean' completo (apaga target/debug e release).
  -NoClean            Nao limpa target/debug automaticamente ao final do script.
  -Help, -h           Exibe esta ajuda e sai.

MANUTENCAO AUTOMATICA DE DISCO:
  Por padrao, ao finalizar, 'cargo clean --manifest-path src-tauri/Cargo.toml --profile dev'
  e executado para liberar target/debug, mantendo target/release em cache.

EXEMPLOS:
  .\release.ps1 -Help
  .\release.ps1 -Version 0.2.1
  .\release.ps1 -Version 0.2.1 -WatchCi
  .\release.ps1 -SkipRelease
  .\release.ps1 -SkipRelease -CleanAll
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
    $cargoLockPath = Join-Path $root "src-tauri\Cargo.lock"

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

    Invoke-Step "Build local release binary (bun run tauri build --no-bundle)" {
        bun run tauri build --no-bundle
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
    } else {
        Write-Host "`nRelease tag v$targetVersion pushed! GitHub Actions is publishing the signed NSIS installer + latest.json." -ForegroundColor Green
        Write-Host "Local executable updated at: $standaloneDst" -ForegroundColor Green
    }
}
finally {
    Pop-Location
}
