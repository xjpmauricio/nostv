# Gera app\icon.png (512x512): ícone genérico "TV" em verde sobre fundo escuro
# (não usa o logótipo da NOS).
# Uso: pwsh -File tools\make-icon.ps1 app\icon.png
Add-Type -AssemblyName System.Drawing
$out = $args[0]; $s = 512
$bmp = New-Object System.Drawing.Bitmap $s, $s, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'; $g.Clear([System.Drawing.Color]::Transparent)
$m = 20; $r = 110; $d = $r * 2; $w = $s - 2 * $m
$p = New-Object System.Drawing.Drawing2D.GraphicsPath
$p.AddArc($m, $m, $d, $d, 180, 90); $p.AddArc($m + $w - $d, $m, $d, $d, 270, 90)
$p.AddArc($m + $w - $d, $m + $w - $d, $d, $d, 0, 90); $p.AddArc($m, $m + $w - $d, $d, $d, 90, 90); $p.CloseFigure()
$grad = New-Object System.Drawing.Drawing2D.LinearGradientBrush((New-Object System.Drawing.PointF 0,0),(New-Object System.Drawing.PointF $s,$s),[System.Drawing.Color]::FromArgb(255,0x1E,0x24,0x2E),[System.Drawing.Color]::FromArgb(255,0x0A,0x0A,0x0F))
$g.FillPath($grad, $p)
$green = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255,0x8B,0xC5,0x3F))
$font = New-Object System.Drawing.Font("Segoe UI", 230, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$sf = New-Object System.Drawing.StringFormat; $sf.Alignment = 'Center'; $sf.LineAlignment = 'Center'
$g.DrawString("TV", $font, $green, (New-Object System.Drawing.RectangleF 0, -10, $s, $s), $sf)
$g.Dispose(); $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
