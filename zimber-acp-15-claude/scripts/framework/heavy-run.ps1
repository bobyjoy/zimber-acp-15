# Create the job before Bash can fork. Its only handle belongs to this launcher
# and closes on process exit, even if MSYS has already lost a parent PID.
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Gate -Name Job -MemberDefinition '
    [DllImport("kernel32", SetLastError=true)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool SetInformationJobObject(IntPtr job, int type, uint[] limits, int bytes);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool QueryInformationJobObject(IntPtr job, int type, byte[] result, int length, IntPtr used);
    static IntPtr owned;

    public static void Own() {
        var job = CreateJobObject(IntPtr.Zero, null);
        // JOBOBJECT_EXTENDED_LIMIT_INFORMATION (class 9), LimitFlags at byte 16.
        var limits = new uint[IntPtr.Size == 8 ? 36 : 28];
        limits[4] = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if (job == IntPtr.Zero || !SetInformationJobObject(job, 9, limits, limits.Length * 4)
            || !AssignProcessToJobObject(job, System.Diagnostics.Process.GetCurrentProcess().Handle))
            throw new System.ComponentModel.Win32Exception();
        owned = job;
    }

    // Sample only this job tree. Do not count unrelated processes on the host.
    public static long ResidentBytes() {
        var buffer = new byte[8 + 4096 * IntPtr.Size];
        if (!QueryInformationJobObject(owned, 3, buffer, buffer.Length, IntPtr.Zero)) return 0;
        long bytes = 0;
        int count = BitConverter.ToInt32(buffer, 4);
        for (int i = 0; i < count; i++) {
            int pid = BitConverter.ToInt32(buffer, 8 + i * IntPtr.Size);
            try {
                using (var p = System.Diagnostics.Process.GetProcessById(pid)) bytes += p.WorkingSet64;
            } catch (System.ArgumentException) { } catch (System.InvalidOperationException) { }
              catch (System.ComponentModel.Win32Exception) { }
        }
        return bytes;
    }
'
[Gate.Job]::Own()
$start = New-Object System.Diagnostics.ProcessStartInfo
$start.UseShellExecute = $false
$start.FileName = $env:ACP_JOB_SHELL
$start.Arguments = $env:ACP_JOB_ARGS
$ready = $env:ACP_JOB_READY
$env:ACP_JOB_SHELL = $env:ACP_JOB_ARGS = $env:ACP_JOB_READY = $null
$command = [System.Diagnostics.Process]::Start($start)
$peak = 0L
$written = 0L
do {
    # "PEAK NOW": the peak for the ledger, the use now for a job that wants to start beside this one (acp.40).
    $current = [Gate.Job]::ResidentBytes()
    if ($current -gt $peak -or $peak -eq 0 -or [Math]::Abs($current - $written) -ge 16MB) {
        if ($current -gt $peak) { $peak = $current }
        # Another program may hold the file for a moment: that must not end the job. The next sample writes it.
        try { [System.IO.File]::WriteAllText($ready, $peak.ToString() + ' ' + $current.ToString()); $written = $current }
        catch { $written = -16MB }
    }
} until ($command.WaitForExit(500))
exit $command.ExitCode
