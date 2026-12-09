# Verificacao de pre-requisitos do notebook de credenciamento.
#
# Somente leitura: nao instala, nao altera configuracao, nao mexe em seguranca.
#
# Texto sem acentos de proposito: o console do Windows garante a leitura
# correta assim em qualquer notebook, independente da pagina de codigo.

$ErrorActionPreference = 'Continue'

$linhas = New-Object System.Collections.Generic.List[string]
$impedimentos = 0
$avisos = 0

function Add-Linha([string]$texto) {
    $script:linhas.Add($texto)
    Write-Output $texto
}

function Add-Item([string]$marca, [string]$titulo, [string[]]$detalhes) {
    Add-Linha ''
    Add-Linha ("  [ {0} ] {1}" -f $marca, $titulo)
    foreach ($d in $detalhes) { Add-Linha ("        " + $d) }
}

Add-Linha '====================================================='
Add-Linha ' CREDENCIAMENTO - Verificacao do notebook'
Add-Linha '====================================================='
Add-Linha ''

# ---------------------------------------------------------------- identificacao
$so = Get-CimInstance Win32_OperatingSystem
$versao = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction SilentlyContinue).DisplayVersion
if (-not $versao) { $versao = '(nao informada)' }
$build = [int]$so.BuildNumber
$arquitetura = $so.OSArchitecture

Add-Linha ("  Notebook ........ {0}" -f $env:COMPUTERNAME)
Add-Linha ("  Windows ........ {0}" -f $so.Caption.Trim())
Add-Linha ("  Versao ......... {0} (build {1})" -f $versao, $build)
Add-Linha ("  Arquitetura .... {0}" -f $arquitetura)
Add-Linha ("  Data ........... {0}" -f (Get-Date -Format 'dd/MM/yyyy HH:mm'))

# ------------------------------------------- Controle Inteligente de Aplicativo
$sacEstado = $null
$chave = 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy'
if (Test-Path $chave) {
    $sacEstado = (Get-ItemProperty -Path $chave -ErrorAction SilentlyContinue).VerifiedAndReputablePolicyState
}

if ($sacEstado -eq 1) {
    $avisos++
    Add-Item 'AVISO ' 'Controle Inteligente de Aplicativo: LIGADO' @(
        'Use o instalador assinado fornecido pelo responsavel pelo evento.',
        'Confira o editor e a validade da assinatura em Propriedades.',
        'Se o Windows bloquear o pacote, encaminhe a mensagem ao responsavel.'
    )
} elseif ($sacEstado -eq 2) {
    $avisos++
    Add-Item 'AVISO ' 'Controle Inteligente de Aplicativo: MODO DE AVALIACAO' @(
        'Pode passar a bloquear a qualquer momento, por decisao do Windows.',
        'Teste o instalador assinado antes do dia do evento.'
    )
} elseif ($sacEstado -eq 0) {
    Add-Item '  OK  ' 'Controle Inteligente de Aplicativo: desligado' @(
        'Nada impede a instalacao por este motivo.'
    )
} else {
    Add-Item '  OK  ' 'Controle Inteligente de Aplicativo: nao existe nesta versao' @(
        'Recurso presente apenas no Windows 11. Nada a fazer.'
    )
}

# ------------------------------------------------------------- versao suportada
$windowsOk = $false
if ($build -ge 22000) { $windowsOk = $true }                       # Windows 11
elseif ($build -ge 19044) { $windowsOk = $true }                   # Windows 10 21H2

if (-not $windowsOk) {
    $impedimentos++
    Add-Item 'IMPEDE' 'Versao do Windows abaixo da suportada' @(
        'Suportado: Windows 10 21H2 (build 19044) ou superior, e Windows 11.',
        ('Este notebook: build ' + $build + '.')
    )
} elseif ($arquitetura -notlike '*64*') {
    $impedimentos++
    Add-Item 'IMPEDE' 'Windows de 32 bits' @(
        'O aplicativo so tem versao de 64 bits.'
    )
} else {
    Add-Item '  OK  ' 'Versao e arquitetura do Windows compativeis' @()
}

# --------------------------------------------------------------- espaco em disco
$disco = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"
$livreGb = [math]::Round($disco.FreeSpace / 1GB, 1)
if ($livreGb -lt 1) {
    $impedimentos++
    Add-Item 'IMPEDE' ("Espaco em disco insuficiente: " + $livreGb + " GB livres") @(
        'A instalacao ocupa cerca de 300 MB. Libere espaco antes.'
    )
} else {
    Add-Item '  OK  ' ("Espaco em disco: " + $livreGb + " GB livres") @()
}

# ------------------------------------------------------------------ impressoras
$virtuais = @(
    'Microsoft Print to PDF', 'Microsoft XPS Document Writer', 'Fax',
    'OneNote', 'Send To OneNote', 'Imprimir no OneNote'
)

$impressoras = @(Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue)
$fisicas = @($impressoras | Where-Object {
    $nome = $_.Name
    -not ($virtuais | Where-Object { $nome -like ("*" + $_ + "*") })
})

$detalhesImpressoras = New-Object System.Collections.Generic.List[string]
foreach ($p in $impressoras) {
    $marcadores = ''
    if ($p.Default) { $marcadores += ' [padrao do Windows]' }
    if ($p.WorkOffline) { $marcadores += ' [OFFLINE]' }
    $detalhesImpressoras.Add('- ' + $p.Name + $marcadores)
}

if ($impressoras.Count -eq 0) {
    $avisos++
    Add-Item 'AVISO ' 'Nenhuma impressora instalada' @(
        'Instale o driver da impressora termica ANTES de instalar o aplicativo.',
        'O driver nao vem junto com o instalador.'
    )
} elseif ($fisicas.Count -eq 0) {
    $avisos++
    Add-Item 'AVISO ' ("Nenhuma impressora fisica encontrada (" + $impressoras.Count + " virtuais)") @(
        ($detalhesImpressoras -join "`r`n        "),
        '',
        'A impressora termica parece nao estar instalada ainda.',
        'Instale o driver dela antes do evento.'
    )
} else {
    Add-Item '  OK  ' ("Impressoras instaladas: " + $impressoras.Count + " (" + $fisicas.Count + " fisica(s))") @(
        ($detalhesImpressoras -join "`r`n        ")
    )
}

# ------------------------------------------------------------- rede do evento
$ips = @()
foreach ($a in (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue)) {
    if ($a.IPAddress -like '127.*') { continue }
    if ($a.InterfaceAlias -like '*Loopback*') { continue }
    # O console do Windows embaralha acentos vindos do sistema; para um
    # relatorio que precisa ser legivel em qualquer notebook, vale trocar.
    $alias = ($a.InterfaceAlias -replace '[^ -~]', '?')
    $ips += ($a.IPAddress + '  (' + $alias + ')')
}

if ($ips.Count -eq 0) {
    $avisos++
    Add-Item 'AVISO ' 'Sem rede: nenhum endereco IPv4 encontrado' @(
        'Se for usar Central e balcoes, conecte este notebook a rede do evento.'
    )
} else {
    Add-Item '  OK  ' ("Enderecos de rede: " + $ips.Count) @(
        ($ips -join "`r`n        "),
        '',
        'Na Central, estes sao os enderecos a ditar para os balcoes',
        'quando a busca automatica nao encontrar (porta 45777).'
    )
}

# O firewall e o que mais costuma travar a Central no dia do evento.
$perfis = @()
foreach ($p in (Get-NetFirewallProfile -ErrorAction SilentlyContinue)) {
    if ($p.Enabled) { $perfis += $p.Name }
}
if ($perfis.Count -gt 0) {
    Add-Item 'AVISO ' ('Firewall do Windows ativo: ' + ($perfis -join ', ')) @(
        'Na CENTRAL, o Windows vai perguntar se permite o aplicativo na rede',
        'no primeiro uso. Marque REDE PRIVADA e clique em Permitir acesso.',
        'Nos balcoes nao e preciso: eles so fazem conexoes de saida.'
    )
    $avisos++
} else {
    Add-Item '  OK  ' 'Firewall do Windows desativado' @()
}

# ---------------------------------------------------- aplicativo ja instalado?
$instalado = $null
$caminhosUninstall = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
foreach ($caminho in $caminhosUninstall) {
    $achado = Get-ItemProperty $caminho -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName -like 'Credenciamento*' } |
        Select-Object -First 1
    if ($achado) { $instalado = $achado; break }
}

if ($instalado) {
    Add-Item '  OK  ' ("Aplicativo ja instalado: versao " + $instalado.DisplayVersion) @(
        'Rodar o instalador de novo atualiza por cima e preserva os dados.'
    )
} else {
    Add-Item '  OK  ' 'Aplicativo ainda nao instalado' @()
}

# ------------------------------------------------------------- dados existentes
$pastaDados = Join-Path $env:APPDATA 'credenciamento-empreenda'
$banco = Join-Path $pastaDados 'data\credenciamento.db'
if (Test-Path $banco) {
    $tamanho = [math]::Round((Get-Item $banco).Length / 1KB, 0)
    Add-Item 'AVISO ' 'Ja existem cadastros neste notebook' @(
        ('Banco local: ' + $banco + ' (' + $tamanho + ' KB)'),
        'Eles serao preservados numa atualizacao. Se quiser comecar do zero,',
        'faca copia da pasta antes de apagar.'
    )
    $avisos++
} else {
    Add-Item '  OK  ' 'Nenhum cadastro anterior neste notebook' @()
}

# ----------------------------------------------------------------------- resumo
Add-Linha ''
Add-Linha '-----------------------------------------------------'
if ($impedimentos -gt 0) {
    Add-Linha (" RESUMO: " + $impedimentos + " item(ns) IMPEDEM o uso, " + $avisos + " aviso(s)")
} elseif ($avisos -gt 0) {
    Add-Linha (" RESUMO: pronto para instalar, com " + $avisos + " aviso(s)")
} else {
    Add-Linha ' RESUMO: notebook pronto para instalar'
}
Add-Linha '-----------------------------------------------------'

Add-Linha ''

# ------------------------------------------------------------ salvar relatorio
$nomeArquivo = 'verificacao-' + $env:COMPUTERNAME + '.txt'
$destinos = @($PSScriptRoot, [Environment]::GetFolderPath('Desktop'), $env:TEMP)
$salvo = $null
foreach ($pasta in $destinos) {
    if (-not $pasta) { continue }
    try {
        $caminho = Join-Path $pasta $nomeArquivo
        $linhas -join "`r`n" | Out-File -FilePath $caminho -Encoding utf8 -ErrorAction Stop
        $salvo = $caminho
        break
    } catch {
        continue
    }
}

if ($salvo) {
    Write-Output (" Relatorio salvo em: " + $salvo)
} else {
    Write-Output ' Nao foi possivel salvar o relatorio em arquivo (sem permissao de escrita).'
}
Write-Output ''
