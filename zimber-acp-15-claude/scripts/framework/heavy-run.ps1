# Create the job before Bash can fork. Its only handle belongs to this launcher
# and closes on process exit, even if MSYS has already lost a parent PID.
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Gate -Name Job -UsingNamespace System.Collections.Generic -MemberDefinition '
    [DllImport("kernel32", SetLastError=true)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool SetInformationJobObject(IntPtr job, int type, uint[] limits, int bytes);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool QueryInformationJobObject(IntPtr job, int type, byte[] result, int length, IntPtr used);
    [DllImport("ntdll")]
    static extern int NtQuerySystemInformation(int type, IntPtr list, int length, out int needed);
    static IntPtr owned, list;
    static int size;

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
    static List<int> Members() {
        var pids = new List<int>();
        var buffer = new byte[8 + 4096 * IntPtr.Size];
        if (!QueryInformationJobObject(owned, 3, buffer, buffer.Length, IntPtr.Zero)) return pids;
        int count = BitConverter.ToInt32(buffer, 4);
        for (int i = 0; i < count; i++) pids.Add(BitConverter.ToInt32(buffer, 8 + i * IntPtr.Size));
        return pids;
    }

    // Every program of this PC in one call: id, then private bytes and working set (SystemProcessInformation, 64-bit offsets).
    // Before acp.47 .NET read this whole list again for each program of the job: 0.35 s a look for 40 programs, 2.4 s for 370.
    // An error gives an empty list: no measurement, so the job keeps its whole booking and leaves no record.
    public static Dictionary<int, long[]> Programs() {
        var programs = new Dictionary<int, long[]>();
        if (IntPtr.Size != 8) return programs;
        int needed, status;
        while ((status = NtQuerySystemInformation(5, list, size, out needed)) == unchecked((int)0xC0000004)) {
            Marshal.FreeHGlobal(list);
            list = IntPtr.Zero;
            list = Marshal.AllocHGlobal(size = Math.Max(needed, size) + 262144);
        }
        if (status != 0) return programs;
        for (long at = list.ToInt64(); ; ) {
            var row = new IntPtr(at);
            programs[(int)Marshal.ReadInt64(row, 80)] = new[] { Marshal.ReadInt64(row, 200), Marshal.ReadInt64(row, 144) };
            int next = Marshal.ReadInt32(row);
            if (next == 0) return programs;
            at += next;
        }
    }

    // Two sums over the job. [0] working sets, the measure of every record before acp.47: each browser counts the pages it shares
    // with the others again (370 browsers: 25 GB, 9.4 in real memory). [1] real memory: of each program the smaller of private
    // bytes (part of them may lie in the page file) and working set, as memory-holders.mjs. A program that ended meanwhile counts 0.
    public static long[] Sum(IEnumerable<int> job, IDictionary<int, long[]> programs) {
        var sum = new long[2];
        long[] p;
        foreach (int pid in job) if (programs.TryGetValue(pid, out p)) {
            sum[0] += p[1];
            sum[1] += Math.Min(p[0], p[1]);
        }
        return sum;
    }
    public static long[] Sample() { return Sum(Members(), Programs()); }
'
[Gate.Job]::Own()
$start = New-Object System.Diagnostics.ProcessStartInfo
$start.UseShellExecute = $false
$start.FileName = $env:ACP_JOB_SHELL
$start.Arguments = $env:ACP_JOB_ARGS
$ready = $env:ACP_JOB_READY
$env:ACP_JOB_SHELL = $env:ACP_JOB_ARGS = $env:ACP_JOB_READY = $null
$command = [System.Diagnostics.Process]::Start($start)
$peak = $realPeak = 0L
$written = @(0L, 0L)
do {
    # "PEAK NOW REALPEAK REALNOW": the peaks for the ledger, the use now for a job that wants to start beside this one (acp.40).
    # The first two stay working sets: a ticket that waited through an update still runs the old reader with this file.
    $now = [Gate.Job]::Sample()
    if ($now[0] -gt $peak -or $now[1] -gt $realPeak -or $peak -eq 0 -or
        [Math]::Abs($now[0] - $written[0]) -ge 16MB -or [Math]::Abs($now[1] - $written[1]) -ge 16MB) {
        $peak = [Math]::Max($peak, $now[0])
        $realPeak = [Math]::Max($realPeak, $now[1])
        # Another program may hold the file for a moment: that must not end the job. The next sample writes it.
        try { [System.IO.File]::WriteAllText($ready, "$peak $($now[0]) $realPeak $($now[1])"); $written = $now }
        catch { $written = @(-16MB, -16MB) }
    }
} until ($command.WaitForExit(500))
exit $command.ExitCode
