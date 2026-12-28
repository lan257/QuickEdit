$ErrorActionPreference = 'Stop'
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$image = $env:QE_TASK_IMAGE
if ($sid -notmatch '^S-1-\d+(-\d+)+$' -or $sid -in 'S-1-5-18','S-1-5-19','S-1-5-20') { exit 1 }
$name = 'QuickEdit.MCP.' + $sid
$service = New-Object -ComObject Schedule.Service
$service.Connect()
$folder = $service.GetFolder('\')
$task = $null
try { $task = $folder.GetTask($name) } catch {
    if ($_.Exception.GetBaseException().HResult -ne -2147024894) { throw }
}
if ($task) {
    $def = $task.Definition
    $action = $def.Actions.Item(1)
    if ($def.Actions.Count -ne 1 -or $action.Path -ne $image -or $action.Arguments -ne '--mcp-boot' -or
        $def.Principal.LogonType -ne 2 -or $def.Principal.RunLevel -ne 0) { exit 2 }
    if ($env:QE_TASK_ENABLE -eq '0') {
        $folder.DeleteTask($name,0)
        exit 0
    }
    if (!$task.Enabled -or $def.Triggers.Count -ne 1 -or $def.Triggers.Item(1).Type -ne 8) { exit 2 }
    exit 0
}
if ($env:QE_TASK_ENABLE -eq '0') { exit 0 }

# Only constants, a validated SID and base64 data cross the UAC boundary.
$register = {
    $ErrorActionPreference = 'Stop'
    $image = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($encodedImage))
    $service = New-Object -ComObject Schedule.Service
    $service.Connect()
    $def = $service.NewTask(0)
    $def.RegistrationInfo.Description = 'QuickEdit MCP (local, at system startup)'
    $def.Principal.UserId = $sid
    $def.Principal.LogonType = 2 # TASK_LOGON_S4U
    $def.Principal.RunLevel = 0 # TASK_RUNLEVEL_LUA
    $def.Settings.ExecutionTimeLimit = 'PT0S'
    $def.Settings.DisallowStartIfOnBatteries = $false
    $def.Settings.StopIfGoingOnBatteries = $false
    $def.Settings.MultipleInstances = 2 # ignore duplicate starts
    $trigger = $def.Triggers.Create(8) # TASK_TRIGGER_BOOT
    $trigger.Enabled = $true
    $action = $def.Actions.Create(0)
    $action.Path = $image
    $action.Arguments = '--mcp-boot'
    # Allow the configuring user to read and delete this specific task without elevation.
    $acl = 'D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGXSD;;;' + $sid + ')'
    $folder = $service.GetFolder('\')
    # TASK_CREATE only, never replace another task, even if it appeared during UAC.
    $null = $folder.RegisterTaskDefinition(('QuickEdit.MCP.' + $sid),$def,2,$sid,$null,2,$acl)
    exit 0
}
$encodedImage = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($image))
$body = "`$sid='$sid'`n`$encodedImage='$encodedImage'`n" + $register.ToString()
$payload = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($body))
try {
    $proc = Start-Process -FilePath "$PSHOME\powershell.exe" -Verb RunAs -Wait -PassThru -ArgumentList @('-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',$payload)
} catch {
    if ($_.Exception.GetBaseException().NativeErrorCode -eq 1223) { exit 3 }
    throw
}
exit $proc.ExitCode
