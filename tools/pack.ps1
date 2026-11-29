# pack.ps1 — 把游戏打包成一个独立文件夹（内含 启动游戏.exe）
# 用法: pwsh -File tools/pack.ps1 [-OutDir <目录>]
param(
  [string]$OutDir = (Join-Path ([Environment]::GetFolderPath('Desktop')) '铁路调度模拟器-独立版')
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$exeName = '启动游戏.exe'

function Say($m) { Write-Host "  $m" }

Write-Host "== 1. 准备目录 ==" -ForegroundColor Cyan
if (Test-Path $OutDir) { Remove-Item -Recurse -Force $OutDir }
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
Say "输出: $OutDir"

Write-Host "== 2. 拷贝游戏文件 ==" -ForegroundColor Cyan
Copy-Item (Join-Path $root 'index.html') $OutDir
foreach ($d in @('assets', 'src')) {
  Copy-Item (Join-Path $root $d) (Join-Path $OutDir $d) -Recurse
}
# 文档与截图（README 里引用了 shots/）
foreach ($f in @('README.md')) {
  $p = Join-Path $root $f
  if (Test-Path $p) { Copy-Item $p $OutDir }
}
$shots = Join-Path $root 'shots'
if (Test-Path $shots) {
  $dst = Join-Path $OutDir 'shots'
  New-Item -ItemType Directory -Path $dst -Force | Out-Null
  # 只带 README 引用到的截图，测试过程产出的 e2e-*.png 不进包
  Get-ChildItem $shots -File -Filter *.png | Where-Object { $_.Name -notlike 'e2e-*' } |
    ForEach-Object { Copy-Item $_.FullName $dst }
}
Say "index.html / assets / src / README.md / shots"

Write-Host "== 3. 生成图标 ==" -ForegroundColor Cyan
$icon = Join-Path $root 'tools\build\icon.ico'
New-Item -ItemType Directory -Path (Join-Path $root 'tools\build') -Force | Out-Null
$py = (Get-Command python -ErrorAction SilentlyContinue)
if ($py) {
  try { & python (Join-Path $root 'tools\make-icon.py') | Out-Null } catch { Write-Warning "图标生成失败，将使用默认图标" }
} else { Write-Warning "未找到 python，跳过自定义图标" }

Write-Host "== 4. 编译启动器 ==" -ForegroundColor Cyan
$csc = @(
  (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
  (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $csc) { throw '找不到 csc.exe（需要 .NET Framework 4.x）' }

$exePath = Join-Path $OutDir $exeName
$cscArgs = @('/target:winexe', '/nologo', '/optimize+', "/out:$exePath")
if (Test-Path $icon) { $cscArgs += "/win32icon:$icon" }
$cscArgs += (Join-Path $root 'tools\launcher.cs')
& $csc @cscArgs
if ($LASTEXITCODE -ne 0) { throw "编译失败 (exit $LASTEXITCODE)" }
Say "$exeName  $([math]::Round((Get-Item $exePath).Length / 1KB, 1)) KB"

Write-Host "== 5. 写说明 ==" -ForegroundColor Cyan
$readme = @'
铁路调度模拟器 · Rail Dispatch Simulator
========================================

【怎么开始】
  双击「启动游戏.exe」——会用你的默认浏览器打开游戏。
  如果浏览器没反应，直接双击 index.html 也一样。

  ⚠ 第一次运行如果弹出「Windows 已保护你的电脑」：
     点「更多信息」→「仍要运行」。
     这是所有没有代码签名证书的 exe 都会有的提示，不是病毒。
     介意的话可以不用 exe，直接双击 index.html。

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
  11 条线路 / 13 座站场，含昆明、昆明北、昆明南、北京、柏林、东京，
  一条三站串联的「成昆通道」，以及最后一关「自建站场」
  （自己铺轨、自己建站台，开工后按你的站场生成时刻表）。
  第一次进游戏会走 10 步新手引导。

【文件说明】
  启动游戏.exe    启动器（只是帮你打开 index.html）
  index.html      游戏入口
  src\            全部游戏逻辑（纯本地，不联网、无依赖）
  assets\         样式表
  shots\          截图
  README.md       完整设计文档（机制、算法、测试）

【运行环境】
  任意现代浏览器（Edge / Chrome / Firefox / Safari）。
  纯静态前端，不需要安装，不需要网络。
'@
$txt = Join-Path $OutDir '游戏说明.txt'
[System.IO.File]::WriteAllText($txt, $readme.Replace("`r`n", "`n").Replace("`n", "`r`n"), (New-Object System.Text.UTF8Encoding $true))
Say "游戏说明.txt"

Write-Host "== 6. 校验 ==" -ForegroundColor Cyan
$sum = (Get-ChildItem $OutDir -Recurse -File | Measure-Object -Property Length -Sum).Sum
$files = (Get-ChildItem $OutDir -Recurse -File | Measure-Object).Count
Say ("{0} 个文件, {1} MB" -f $files, [math]::Round($sum / 1MB, 2))
$chk = & $exePath --check 2>&1
Say "启动器自检: $chk"

Write-Host "== 7. 打 zip ==" -ForegroundColor Cyan
$zip = "$OutDir.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path (Join-Path $OutDir '*') -DestinationPath $zip -CompressionLevel Optimal
Say ("zip: $zip  {0} MB" -f [math]::Round((Get-Item $zip).Length / 1MB, 2))

Write-Host "`n完成 ✅  $OutDir" -ForegroundColor Green
