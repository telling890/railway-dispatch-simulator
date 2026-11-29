# pack.ps1 — 打包成独立文件夹：单个 exe（内置游戏，不需要任何 html / 浏览器标签页）
# 用法: pwsh -File tools/pack.ps1 [-OutDir <目录>]
param(
  [string]$OutDir = (Join-Path ([Environment]::GetFolderPath('Desktop')) '铁路调度模拟器-独立版')
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

# 输出目录必须是绝对路径，且不能落在仓库里（否则会把 exe/zip 提交进去）
$desk = [Environment]::GetFolderPath('Desktop')
if ([string]::IsNullOrWhiteSpace($desk)) { $desk = Join-Path $env:USERPROFILE 'Desktop' }
if ([string]::IsNullOrWhiteSpace($OutDir)) { $OutDir = Join-Path $desk '铁路调度模拟器-独立版' }
$OutDir = [System.IO.Path]::GetFullPath($OutDir)
if ($OutDir.StartsWith([System.IO.Path]::GetFullPath($root), [StringComparison]::OrdinalIgnoreCase)) {
  $OutDir = Join-Path $desk '铁路调度模拟器-独立版'
  Write-Warning "输出目录不能放在仓库里，已改到 $OutDir"
}
$build = Join-Path $PSScriptRoot 'build'
$exeName = '铁路调度模拟器.exe'
function Say($m) { Write-Host "  $m" }

New-Item -ItemType Directory -Path $build -Force | Out-Null

# ---------------------------------------------------------------- 1. 内联成单文件 html
Write-Host "== 1. 内联游戏资源 ==" -ForegroundColor Cyan
& python (Join-Path $PSScriptRoot 'inline-html.py')
if ($LASTEXITCODE -ne 0) { throw 'inline-html.py 失败' }
$gameHtml = Join-Path $build 'game.html'
Say ("game.html {0} KB" -f [math]::Round((Get-Item $gameHtml).Length / 1KB, 1))

# ---------------------------------------------------------------- 2. 图标
Write-Host "== 2. 图标 ==" -ForegroundColor Cyan
$icon = Join-Path $build 'icon.ico'
try { & python (Join-Path $PSScriptRoot 'make-icon.py') | Out-Null } catch { Write-Warning '图标生成失败，使用默认图标' }
Say $(if (Test-Path $icon) { 'icon.ico 就绪' } else { '无自定义图标' })

# ---------------------------------------------------------------- 3. WebView2 SDK（带缓存）
Write-Host "== 3. WebView2 SDK ==" -ForegroundColor Cyan
$sdkRoot = Join-Path $build 'wv2'
$need = -not (Test-Path (Join-Path $sdkRoot 'Microsoft.Web.WebView2.Core.dll'))
if ($need) {
  $ver = (Invoke-RestMethod 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/index.json' -TimeoutSec 40).versions |
         Where-Object { $_ -notmatch '-' } | Select-Object -Last 1
  $url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$ver/microsoft.web.webview2.$ver.nupkg"
  $nupkg = Join-Path $build 'wv2.nupkg'
  Say "下载 WebView2 SDK $ver ..."
  Invoke-WebRequest -Uri $url -OutFile $nupkg -TimeoutSec 300 -UseBasicParsing
  $ex = Join-Path $build 'wv2raw'
  if (Test-Path $ex) { Remove-Item -Recurse -Force $ex }
  Expand-Archive -Path $nupkg -DestinationPath $ex -Force
  Remove-Item -Force $nupkg
  New-Item -ItemType Directory -Path $sdkRoot -Force | Out-Null
  Copy-Item (Join-Path $ex 'lib\net462\Microsoft.Web.WebView2.Core.dll') $sdkRoot
  Copy-Item (Join-Path $ex 'lib\net462\Microsoft.Web.WebView2.WinForms.dll') $sdkRoot
  Copy-Item (Join-Path $ex 'runtimes\win-x64\native\WebView2Loader.dll') $sdkRoot
  Remove-Item -Recurse -Force $ex
  Say '已缓存到 tools/build/wv2'
} else { Say '使用已缓存的 SDK' }

$core = Join-Path $sdkRoot 'Microsoft.Web.WebView2.Core.dll'
$wf   = Join-Path $sdkRoot 'Microsoft.Web.WebView2.WinForms.dll'
$load = Join-Path $sdkRoot 'WebView2Loader.dll'

# ---------------------------------------------------------------- 4. 编译
Write-Host "== 4. 编译桌面程序 ==" -ForegroundColor Cyan
$csc = @(
  (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
  (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $csc) { throw '找不到 csc.exe（需要 .NET Framework 4.x）' }

$exePath = Join-Path $build $exeName
if (Test-Path $exePath) { Remove-Item -Force $exePath }
& $csc @(
  '/nologo', '/target:winexe', '/optimize+',
  "/out:$exePath",
  "/win32icon:$icon",
  "/r:$core", "/r:$wf",
  '/r:System.dll', '/r:System.Drawing.dll', '/r:System.Windows.Forms.dll', '/r:System.Core.dll',
  "/res:$gameHtml,game.html",
  "/res:$load,v2loader.dll",
  "/res:$core,wv2core.dll",
  "/res:$wf,wv2winforms.dll",
  (Join-Path $PSScriptRoot 'app.cs')
) 2>&1 | ForEach-Object { if ($_ -match 'error|错误') { Write-Host $_ -ForegroundColor Red } }
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $exePath)) { throw "编译失败 (exit $LASTEXITCODE)" }
Say ("$exeName  {0} KB" -f [math]::Round((Get-Item $exePath).Length / 1KB, 1))

# ---------------------------------------------------------------- 5. 组装文件夹
Write-Host "== 5. 组装 ==" -ForegroundColor Cyan
if (Test-Path $OutDir) { Remove-Item -Recurse -Force $OutDir }
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
Copy-Item $exePath (Join-Path $OutDir $exeName)
Say "输出: $OutDir"

$readme = @'
铁路调度模拟器 · Rail Dispatch Simulator
========================================

【怎么开始】
  双击「铁路调度模拟器.exe」。
  —— 它自己就是一个游戏窗口，不需要打开浏览器、不需要任何 html 文件。

  整个游戏（样式 + 全部逻辑）都编译在这个 exe 里面了，
  拷到任何一台 Windows 10/11 上双击就能玩，不联网。

  ⚠ 第一次运行可能出现「Windows 已保护你的电脑」：
     点「更多信息」→「仍要运行」。
     这是所有没有购买代码签名证书的 exe 都会有的提示，不是病毒。

【这游戏在玩什么】
  你是车站唯一的调度员。列车开到信号机前会停下来等你，
  你要给它排一条进路，把它送进该去的站台。

  1. 点击站台（或列车）→ 放行。
  2. 进路一旦排出，沿途区段和道岔立刻被锁住，
     一直到车尾出清才解锁 —— 这段时间别人进不来。
  3. 站台被占了：可以改停别的台（评分 ×0.8，−25），也可以让它等（会晚点）。
  4. 忙不过来就买「自动进路」（顶栏机器人按钮 / 按 A）：
     ¥450 买断一个站台，之后去那里的车自动放行。
  5. 中途会有「合同」报价找上门，接不接由你 ——
     接了赚钱，但会挤占咽喉和站台。
  6. 三次调度失误 = 本关失败；全部办结后按总收益评 1–3 星。

【有什么内容】
  11 条线路 / 13 座站场 / 199 趟车，含昆明、昆明北、昆明南、北京、柏林、东京，
  一条三站串联的「成昆通道」，以及最后一关「自建站场」
  （自己铺轨、自己建站台，开工后按你的站场生成时刻表）。
  第一次进游戏会走 10 步新手引导。

【快捷键】
  空格     暂停 / 继续
  1 2 3 4  ×1 / ×3 / ×10 / ×25
  L        列车列表
  A        自动进路
  F        复位视角
  滚轮     缩放        拖拽  平移

【存档在哪】
  %LOCALAPPDATA%\RailDispatchSimulator\
  最高分和设置存在这里；想清空进度就删掉这个文件夹。

【技术说明】
  程序用系统自带的 .NET Framework 4.x 运行，界面用 WebView2 渲染。
  Windows 10/11 默认都带这两个组件；万一 WebView2 不可用，
  会自动改用 Edge 的独立应用窗口打开，同样没有地址栏和标签页。
  不写注册表、不联网、不需要安装。
'@
$txt = Join-Path $OutDir '游戏说明.txt'
[System.IO.File]::WriteAllText($txt, $readme.Replace("`r`n", "`n").Replace("`n", "`r`n"), (New-Object System.Text.UTF8Encoding $true))
Say '游戏说明.txt'

# ---------------------------------------------------------------- 6. 校验
Write-Host "== 6. 校验 ==" -ForegroundColor Cyan
$p = Start-Process -FilePath (Join-Path $OutDir $exeName) -ArgumentList '--check' -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "自检失败 (exit $($p.ExitCode))" }
Say '内置资源 + 本地服务 自检通过'

$log = Join-Path $env:TEMP 'raildispatch-selftest.txt'
Remove-Item $log -ErrorAction SilentlyContinue
$p2 = Start-Process -FilePath (Join-Path $OutDir $exeName) -ArgumentList '--selftest' -Wait -PassThru
if (Test-Path $log) { Get-Content $log -Encoding UTF8 | ForEach-Object { Say $_ } }
if ($p2.ExitCode -ne 0) { Write-Warning "窗口自检退出码 $($p2.ExitCode)" } else { Say '桌面窗口加载游戏 自检通过' }

# ---------------------------------------------------------------- 7. zip
Write-Host "== 7. 打 zip ==" -ForegroundColor Cyan
$zip = "$OutDir.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path (Join-Path $OutDir '*') -DestinationPath $zip -CompressionLevel Optimal
$sum = (Get-ChildItem $OutDir -Recurse -File | Measure-Object -Property Length -Sum).Sum
Say ("{0} 个文件, {1} MB" -f (Get-ChildItem $OutDir -Recurse -File | Measure-Object).Count, [math]::Round($sum / 1MB, 2))
Say ("zip: {0}  {1} MB" -f $zip, [math]::Round((Get-Item $zip).Length / 1MB, 2))

Write-Host "`n完成 ✅  $OutDir" -ForegroundColor Green
