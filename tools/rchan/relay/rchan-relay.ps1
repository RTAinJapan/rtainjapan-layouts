<#
.SYNOPSIS
  卓の Rちゃん (USB でつないだライト) に、その卓の音が配信に乗っているかを伝える中継。

.DESCRIPTION
  nodecg の GET <Url>/rchan/deck-on-air/<Deck> を IntervalMs ごとに読み、
  返ってきた ON / OFF / UNKNOWN を 1 行ずつ USB シリアルで Rちゃんに送る。
  nodecg に繋がらないときは UNKNOWN を送る (Rちゃんは点滅する)。
  Rちゃんが抜けたら探し直し、挿し直せば自動で繋がる。

  Windows に最初から入っている Windows PowerShell 5.1 で動く (インストール不要)。
  設定はこのスクリプトと同じフォルダの rchan-relay.json か、引数で渡す (引数が優先)。

.EXAMPLE
  rchan-relay.bat -Url http://192.168.1.10:9090 -Deck A
.EXAMPLE
  rchan-relay.bat -Url http://192.168.1.10:9090 -Deck B -Port COM5
#>
param(
	# nodecg の URL (例: http://192.168.1.10:9090)
	[string]$Url,
	# この PC の卓 (A / B)
	[string]$Deck,
	# Rちゃんの COM ポート。省略すると Rちゃんを探す
	[string]$Port,
	# nodecg を読む間隔 (ms)
	[int]$IntervalMs = 0
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Ports

# ---- 設定 -------------------------------------------------------
$configPath = Join-Path $PSScriptRoot "rchan-relay.json"
if (Test-Path $configPath) {
	$config = Get-Content -Raw -Encoding UTF8 $configPath | ConvertFrom-Json
	if (-not $Url -and $config.url) { $Url = [string]$config.url }
	if (-not $Deck -and $config.deck) { $Deck = [string]$config.deck }
	if (-not $Port -and $config.port) { $Port = [string]$config.port }
	if ($IntervalMs -le 0 -and $config.intervalMs) { $IntervalMs = [int]$config.intervalMs }
}
if ($IntervalMs -le 0) { $IntervalMs = 500 }
if (-not $Url) { throw "nodecg の URL がありません。rchan-relay.json の url か -Url で指定してください (例: http://192.168.1.10:9090)" }
$Deck = ([string]$Deck).Trim().ToUpper()
if ($Deck -ne "A" -and $Deck -ne "B") { throw "卓は A か B で指定してください (rchan-relay.json の deck か -Deck)" }
$stateUrl = $Url.TrimEnd("/") + "/rchan/deck-on-air/" + $Deck

# Rちゃんに使うマイコンの USB VID (Raspberry Pi RP2040 / Seeed XIAO / Adafruit)
$knownVids = @("2E8A", "2886", "239A")

$host.UI.RawUI.WindowTitle = "Rちゃん中継 ($Deck 卓)"

function Write-Log([string]$message) {
	Write-Host ("{0}  {1}" -f (Get-Date -Format "HH:mm:ss"), $message)
}

# ---- nodecg -----------------------------------------------------
function Get-DeckState {
	try {
		$request = [System.Net.HttpWebRequest]::Create($stateUrl)
		$request.Timeout = 1000
		$request.ReadWriteTimeout = 1000
		$request.Proxy = $null
		$response = $request.GetResponse()
		try {
			$reader = New-Object System.IO.StreamReader($response.GetResponseStream())
			$text = $reader.ReadToEnd().Trim().ToUpper()
		} finally {
			$response.Close()
		}
		if ($text -eq "ON" -or $text -eq "OFF" -or $text -eq "UNKNOWN") {
			return @{ State = $text; Error = "" }
		}
		return @{ State = "UNKNOWN"; Error = "nodecg の応答を解釈できない ($text)" }
	} catch {
		$e = $_.Exception
		if ($e.InnerException) { $e = $e.InnerException }
		return @{ State = "UNKNOWN"; Error = "nodecg に繋がらない ($($e.Message))" }
	}
}

# ---- Rちゃん (USB シリアル) ---------------------------------------
# 探す候補の COM ポート。指定があればそれだけ、なければ VID が合うもの
function Get-CandidatePorts {
	if ($Port) { return @($Port) }
	$found = @()
	try {
		$devices = Get-CimInstance -ClassName Win32_PnPEntity -Filter "Name LIKE '%(COM%'" -ErrorAction Stop
		foreach ($d in $devices) {
			$vidMatch = [regex]::Match([string]$d.PNPDeviceID, "VID_([0-9A-F]{4})")
			$comMatch = [regex]::Match([string]$d.Name, "\((COM\d+)\)")
			if ($vidMatch.Success -and $comMatch.Success -and $knownVids -contains $vidMatch.Groups[1].Value) {
				$found += $comMatch.Groups[1].Value
			}
		}
	} catch {
		# CIM が使えない環境では -Port の指定が要る
	}
	return $found
}

# 開いて `?` を送り、`RCHAN` と答えたら Rちゃんとみなす
function Open-Rchan([string]$name) {
	$serial = New-Object System.IO.Ports.SerialPort($name, 115200)
	$serial.NewLine = "`n"
	$serial.ReadTimeout = 300
	$serial.WriteTimeout = 1000
	try {
		$serial.Open()
		# RP2040 などの USB シリアルは、DTR が立っていないと返事を送ってこないことがある。
		# DTR を持たないポート (仮想シリアルなど) では設定に失敗するが、そのまま使う
		try { $serial.DtrEnable = $true; $serial.RtsEnable = $true } catch {}
		Start-Sleep -Milliseconds 200
		$serial.DiscardInBuffer()
		for ($i = 0; $i -lt 3; $i++) {
			$serial.WriteLine("?")
			$deadline = (Get-Date).AddMilliseconds(600)
			while ((Get-Date) -lt $deadline) {
				# 返事がまだ来ていなければ ReadLine はタイムアウトの例外になる
				$line = ""
				try { $line = $serial.ReadLine().Trim() } catch {}
				if ($line.StartsWith("RCHAN")) { return $serial }
			}
		}
	} catch {
	}
	try { $serial.Close() } catch {}
	return $null
}

function Find-Rchan {
	foreach ($name in Get-CandidatePorts) {
		$serial = Open-Rchan $name
		if ($serial) { return $serial }
	}
	return $null
}

# ---- メインループ -----------------------------------------------
Write-Log "Rちゃん中継を開始: $Deck 卓 / $stateUrl"
if ($Port) { Write-Log "COM ポート: $Port" } else { Write-Log "COM ポート: 自動で探す" }
Write-Log "止めるときは Ctrl+C"

$serial = $null
$lastSearch = [datetime]::MinValue
$lastState = ""
$lastError = ""
$warnedNotFound = $false

try {
	while ($true) {
		$tickStart = Get-Date

		if (-not $serial -and ((Get-Date) - $lastSearch).TotalMilliseconds -ge 2000) {
			$lastSearch = Get-Date
			$serial = Find-Rchan
			if ($serial) {
				Write-Log "Rちゃんに接続: $($serial.PortName)"
				$warnedNotFound = $false
				$lastState = ""
			} elseif (-not $warnedNotFound) {
				Write-Log "Rちゃんが見つからない。USB を確認してください (見つかるまで探し続けます)"
				$warnedNotFound = $true
			}
		}

		$result = Get-DeckState
		if ($result.Error -ne $lastError) {
			if ($result.Error) { Write-Log $result.Error } elseif ($lastError) { Write-Log "nodecg に再接続" }
			$lastError = $result.Error
		}
		if ($result.State -ne $lastState) {
			$label = @{ ON = "配信中 (点灯)"; OFF = "配信に出ていない"; UNKNOWN = "不明 (点滅)" }[$result.State]
			Write-Log "$Deck 卓: $label"
			$lastState = $result.State
		}

		if ($serial) {
			try {
				$serial.WriteLine($result.State)
				if ($serial.BytesToRead -gt 0) { $serial.DiscardInBuffer() }
			} catch {
				Write-Log "Rちゃんとの接続が切れた ($($_.Exception.Message))"
				try { $serial.Close() } catch {}
				$serial = $null
				$lastSearch = [datetime]::MinValue
			}
		}

		$elapsed = ((Get-Date) - $tickStart).TotalMilliseconds
		$wait = [int]($IntervalMs - $elapsed)
		if ($wait -gt 0) { Start-Sleep -Milliseconds $wait }
	}
} finally {
	if ($serial) {
		try { $serial.Close() } catch {}
	}
}
