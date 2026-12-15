param([string]$FixtureRoot='.acceptance/books-audiobooks/curated-audio')
$ErrorActionPreference='Stop'
$root=Join-Path $PWD $FixtureRoot
$items=Get-Content (Join-Path $root 'narration.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$voice=New-Object -ComObject SAPI.SpVoice
try {
  $voices=$voice.GetVoices()
  foreach($item in $items){
    $voice.Voice=$voices.Item(([int]$item.id)%$voices.Count)
    $item | Add-Member -NotePropertyName narrator -NotePropertyValue ($voice.Voice.GetDescription()) -Force
    for($i=0;$i -lt 2;$i++){
      $stream=New-Object -ComObject SAPI.SpFileStream
      try {$stream.Open((Join-Path $root "$($item.id)-$i.wav"),3,$false);$voice.AudioOutputStream=$stream;[void]$voice.Speak($item.chapters[$i],0)}
      finally {$stream.Close();[void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($stream)}
    }
  }
  ConvertTo-Json -InputObject @($items) -Depth 5 | Set-Content (Join-Path $root 'narration.json') -Encoding UTF8
} finally {[void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($voice)}
